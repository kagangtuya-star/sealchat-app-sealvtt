import { breakIntersections, computeViewport, type Segment } from '../src/legacy/helpers/visibility.ts'
import { blocksMovement, blocksSight, doorMidpoint, visibleWallRuns, wallColliders } from '../src/collision.ts'
import { cellOrigin, encodeHeights, heights } from '../src/terrain.ts'
import {
  distance,
  fogs,
  hits,
  maskSize,
  privileged,
  visibleMark,
  type Board,
  type Collider,
  type DoorView,
  type Point,
  type Scene,
} from '../src/model.ts'

// The polygon never leaves the worker: a wall behind fog must not be discoverable
// by inspecting the client's copy of the scene.
type Field = ReturnType<typeof makeField>
type Geometry = { key: string; walls: Segment[]; colliders: Collider[] }
type SightCache = { geometry: Geometry; fields: Map<string, Field> }

// Capture only this source and its geometry. Retaining a prior view here would
// keep every older scene alive through the chain of shared fields.
function makeField(walls: Segment[], board: Board, p: Point, r: number, orientation: number, angle: number) {
  // Wall projection samples many distinct y coordinates, including offsets
  // just outside an edge. Index only the edges crossing each horizontal band.
  const band = (y: number) => Math.max(0, Math.min(31, Math.floor(y * 32 / board.height)))
  let bands: Array<Array<[Point, Point]>> | undefined
  const rows = new Map<number, number[]>()
  function crossings(y: number) {
    const cached = rows.get(y)
    if (cached) return cached
    if (!bands) {
      bands = Array.from({ length: 32 }, () => [])
      const poly = computeViewport([p.x, p.y], walls, [0, 0], [board.width, board.height]).map(([x, y]) => ({ x, y }))
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const a = poly[i], b = poly[j]
        if (a.y === b.y) continue
        const edge: [Point, Point] = [a, b]
        const last = band(Math.max(a.y, b.y))
        for (let k = band(Math.min(a.y, b.y)); k <= last; k++) bands[k].push(edge)
      }
    }
    const xs: number[] = []
    for (const [a, b] of bands[band(y)]) {
      if ((a.y > y) !== (b.y > y)) xs.push(((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x)
    }
    xs.sort((a, b) => a - b)
    if (rows.size < 512) rows.set(y, xs)
    return xs
  }
  function contains(q: Point) {
    const dx = q.x - p.x, dy = q.y - p.y
    if (!dx && !dy) return true
    if (dx * dx + dy * dy > r * r) return false
    if (walls.length) {
      const xs = crossings(q.y)
      let inside = false
      for (let i = 0; i < xs.length; i++) if (q.x < xs[i]) inside = !inside
      if (!inside) return false
    }
    if (angle >= 360) return true
    const direction = (Math.atan2(dy, dx) * 180) / Math.PI + 90
    return Math.abs(((direction - orientation + 900) % 360) - 180) <= angle / 2
  }
  // A circular source intersects a scanline in intervals. Fill whole runs
  // instead of performing a polygon test for every cell of every light.
  const { step, cols } = maskSize(board)
  contains.paint = (row: Uint8Array, y: number, value: number) => {
    const dy = y - p.y
    if (Math.abs(dy) > r) return
    const half = Math.sqrt(Math.max(0, r * r - dy * dy))
    const xs = walls.length ? crossings(y) : [-Infinity, Infinity]
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const a = Math.max(xs[i], p.x - half), b = Math.min(xs[i + 1], p.x + half)
      if (a > b) continue
      let start = Math.max(0, Math.floor(a / step - 0.5))
      let end = Math.min(cols, Math.ceil(b / step - 0.5) + 1)
      const inside = (col: number) => {
        const x = (col + 0.5) * step
        return x >= xs[i] && x < xs[i + 1] && (x - p.x) ** 2 + dy * dy <= r * r
      }
      while (start < end && !inside(start)) start++
      while (end > start && !inside(end - 1)) end--
      if (angle >= 360) row.fill(value, start, end)
      else for (let col = start; col < end; col++) {
        if (contains({ x: (col + 0.5) * step, y })) row[col] = value
      }
    }
    const center = Math.round(p.x / step - 0.5)
    if (!dy && (center + 0.5) * step === p.x) row[center] = value
  }
  return contains
}

export function sight(scene: Scene, board: Board, previous?: SightCache) {
  const enabled = scene.fogEnabled !== false
  const dynamic = enabled && scene.dynamic
  const fog = enabled ? scene.marks.filter((m) => fogs.includes(m.kind) && !m.open) : []
  const barriers = scene.marks.filter(m => blocksSight(m) || blocksMovement(m))
  const key = JSON.stringify([board.width, board.height, dynamic,
    barriers.map(m => [m.kind, m.open, m.points])])
  const reuse = previous?.geometry.key === key
  const geometry: Geometry = reuse ? previous.geometry : {
    key,
    colliders: wallColliders(barriers),
    walls: dynamic ? breakIntersections(barriers.filter(blocksSight)
      .map(({ points: [a, b] }) => [[a.x, a.y], [b.x, b.y]])) : [],
  }
  const fields = new Map<string, Field>()
  function field(p: Point, r: number, orientation = 0, angle = 360) {
    const id = JSON.stringify([p.x, p.y, r, orientation, angle])
    const result = fields.get(id) ?? (reuse ? previous.fields.get(id) : undefined) ??
      makeField(geometry.walls, board, { x: p.x, y: p.y }, r, orientation, angle)
    fields.set(id, result)
    return result
  }
  const exposed = scene.pieces.filter((p) => !p.hidden)
  const eyes = dynamic
    ? exposed.filter((p) => p.shareVision && p.sight).map((p) => field(p, p.sight * scene.grid.size, p.rotation, p.angle))
    : []
  const lights =
    dynamic && scene.dark
      ? [
          ...exposed.filter((p) => p.lit && p.light).map((p) => field(p, p.light * scene.grid.size)),
          ...scene.marks
            .filter((m) => m.kind === 'light' && !m.open)
            .map(({ points: [a, b],beam }) => field(a, distance(a, b)*(beam?.bright??1),beam?.direction,beam?.angle)),
        ]
      : []
  const dim =
    dynamic && scene.dark
      ? [...exposed.filter((p) => p.lit && p.dim > p.light).map((p) => field(p, p.dim * scene.grid.size)),
        ...scene.marks.filter(m=>m.kind==='light' && !m.open && m.beam && m.beam.bright<1)
          .map(({points:[a,b],beam})=>field(a,distance(a,b),beam?.direction,beam?.angle))]
      : []
  function visibility(p: Point) {
    for (let i = fog.length - 1; i >= 0; i--) {
      if (!hits(fog[i], p)) continue
      if (fog[i].kind.startsWith('fog')) return 0
      break
    }
    if (!dynamic) return 2
    if (!eyes.some((f) => f(p))) return 1
    if (!scene.dark || lights.some((f) => f(p))) return 2
    return dim.some((f) => f(p)) ? 3 : 1
  }
  const visible = (p: Point) => visibility(p) >= 2
  function scan(y: number, cols: number) {
    if (!dynamic || fog.length) return
    const seen = new Uint8Array(cols)
    const light = new Uint8Array(cols)
    for (const eye of eyes) eye.paint(seen, y, 1)
    for (const field of dim) field.paint(light, y, 3)
    for (const field of lights) field.paint(light, y, 2)
    return (x: number) => seen[x] ? (scene.dark ? light[x] || 1 : 2) : 1
  }
  function onWall(a: Point, b: Point, p: Point) {
    const v = visibility(p)
    if (v !== 1) return v >= 2
    // A closed edge may lie just outside the visibility polygon. Never offset through manual fog.
    const len = distance(a, b) || 1
    const nx = (a.y - b.y) / len * 0.001, ny = (b.x - a.x) / len * 0.001
    return visible({ x: p.x + nx, y: p.y + ny }) || visible({ x: p.x - nx, y: p.y - ny })
  }
  const pieces = exposed.filter(visible).map((t) => ({ ...t, bars: t.bars.filter((b) => !b.private) }))
  const ids = new Set(pieces.map((p) => p.id))
  return { visible, ids, pieces, visibility, scan, onWall, masked: dynamic || fog.length > 0, geometry, fields }
}

type Source = Point & { radius: number; key: string }
type LightingCache = {
  view: ReturnType<typeof sight>
  mask: string
  edges: string
  memory: string
  inputMemory: string
  environment: string
  sources: Map<string, Source>
}

export function trackingSight(scene: Scene, board: Board, poses: Map<string, Point>, previous: SightCache) {
  const pieces = scene.pieces.map(p => {
    const pose = poses.get(p.id)
    return pose && !p.hidden ? { ...p, x: pose.x, y: pose.y } : p
  })
  return sight({ ...scene, pieces }, board, previous)
}

export function lightingFrame(scene: Scene, board: Board, tracking?: { poses: Map<string, Point>; view?: ReturnType<typeof sight> }, previous?: LightingCache) {
  const { step, cols, rows } = maskSize(board)
  if (tracking) {
    const pieces = scene.pieces.map(p => {
      const pose = tracking.poses.get(p.id)
      if (!pose || p.hidden) return p
      return { ...p, x: pose.x, y: pose.y }
    })
    scene = { ...scene, pieces }
  }
  const view = tracking?.view ?? sight(scene, board, previous?.view)
  const inputMemory = scene.memory
  const environment = JSON.stringify([board.width, board.height, scene.grid.size, scene.fogEnabled,
    scene.dynamic, scene.dark, scene.marks])
  const sources = new Map<string, Source>()
  if (scene.dynamic && scene.fogEnabled !== false) for (const p of scene.pieces) {
    if (p.hidden) continue
    const radius = Math.max(p.shareVision ? p.sight : 0, scene.dark && p.lit ? Math.max(p.light, p.dim) : 0) * scene.grid.size
    if (radius) sources.set(p.id, { x: p.x, y: p.y, radius, key: JSON.stringify([
      p.x, p.y, p.shareVision, p.sight, p.angle, p.rotation, p.lit, p.light, p.dim,
    ]) })
  }
  const cache = { view, environment, sources, inputMemory }
  // A changed source can affect only its old and new footprints. Never use a
  // transient frame as the base for exploration or a different audience.
  const base = previous?.environment === environment && previous.inputMemory === inputMemory ? previous : undefined
  let left = 0, right = cols, top = 0, bottom = rows
  if (base && view.masked) {
    left = cols
    top = rows
    right = bottom = 0
    const include = ({ x, y, radius }: Source) => {
      left = Math.min(left, Math.max(0, Math.floor((x - radius) / step)))
      right = Math.max(right, Math.min(cols, Math.ceil((x + radius) / step)))
      top = Math.min(top, Math.max(0, Math.floor((y - radius) / step)))
      bottom = Math.max(bottom, Math.min(rows, Math.ceil((y + radius) / step)))
    }
    for (const [id, old] of base.sources) if (sources.get(id)?.key !== old.key) include(old)
    for (const [id, next] of sources) if (base.sources.get(id)?.key !== next.key) include(next)
    if (!bottom && !tracking) return { ...cache, mask: base.mask, memory: base.memory, edges: base.edges, unchanged: true }
  }
  let mask = '',
    edges = '',
    memory = ''
  if (view.masked) {
    const priorMask = base?.mask || ''
    for (let y = top; y < bottom; y++) {
      const scan = view.scan((y + 0.5) * step, cols)
      mask += priorMask.slice(mask.length, y * cols + left)
      if (!tracking && base) memory += base.memory.slice(memory.length, y * cols + left)
      for (let x = left; x < right; x++) {
        const v = scan ? scan(x) : view.visibility({ x: (x + 0.5) * step, y: (y + 0.5) * step })
        const known = scene.memory[y * cols + x] === '1' || (scene.dynamic && v >= 2)
        mask += v >= 2 ? String(v) : v === 1 && known ? '1' : '0'
        if (!tracking) memory += known ? '1' : '0'
      }
    }
    mask += priorMask.slice(mask.length)
    if (tracking) memory = scene.memory
    else if (base) memory += base.memory.slice(memory.length)
    // Refine only transitions. Keep exploration on the original grid and cap
    // the extra work and RPC size even for highly fragmented brush strokes.
    if (scene.dynamic) {
      let budget = tracking ? 900 : 1536
      for (let i = 0; i < mask.length && budget; i++) {
        const x = i % cols, y = Math.floor(i / cols), center = mask[i]
        if ((!x || mask[i - 1] === center) && (x === cols - 1 || mask[i + 1] === center) &&
            (!y || mask[i - cols] === center) && (y === rows - 1 || mask[i + cols] === center)) continue
        budget--
        let packed = 0, changed = false
        for (let j = 0; j < 9; j++) {
          const v = j === 4 ? Number(center) : view.visibility({
            x: (x + (j % 3 + 0.5) / 3) * step,
            y: (y + (Math.floor(j / 3) + 0.5) / 3) * step,
          })
          const value = v === 1 && memory[i] !== '1' && Number(center) < 2 ? 0 : v
          packed |= value << (2 * j)
          if (value !== Number(center)) changed = true
        }
        if (changed) edges += i.toString(36).padStart(3, '0') + packed.toString(36).padStart(4, '0')
      }
    }
  }
  return { ...cache, mask, edges, memory, unchanged: false }
}

export function explore(scene: Scene, board: Board, update: boolean, previous?: LightingCache & { player: Scene }) {
  const frame = lightingFrame(scene, board, undefined, previous)
  const { view, memory } = frame
  if (update && scene.dynamic && view.masked) frame.inputMemory = scene.memory = memory
  const b = scene.battle
  const known: typeof b.known = {}
  for (const id of b.ids) {
    const token = scene.pieces.find((p) => p.id === id)
    if (!token || token.hidden) continue
    if (view.ids.has(id)) known[id] = { name: token.name, asset: token.asset }
    else if (b.known[id]) known[id] = b.known[id]
  }
  const ids = b.ids.filter((id) => known[id])
  const turn = ids.includes(b.current)
    ? { current: b.current, round: b.round }
    : b.lastPublic && ids.includes(b.lastPublic.current)
      ? b.lastPublic
      : { current: ids[0] || '', round: 1 }
  if (update) {
    b.known = known
    b.lastPublic = turn
  }
  const reuseWalls = frame.unchanged && previous && previous.player.allowPlayerDoors === scene.allowPlayerDoors
  const doors: DoorView[] = reuseWalls ? previous.player.doors ?? [] : []
  const colliders: Collider[] = reuseWalls ? previous.player.colliders ?? [] : []
  let surfaces = reuseWalls ? previous.player.surfaces || '' : ''
  const openDoors: Collider[] = reuseWalls ? previous.player.openDoors ?? [] : []
  const { step } = maskSize(board)
  if (!reuseWalls) for (const m of scene.marks) {
    const [a, b] = m.points
    if (!b) continue
    let door = false
    if (scene.allowPlayerDoors && m.kind === 'door') {
      const center = doorMidpoint(m.points)
      door = view.onWall(a, b, center)
      if (door) doors.push({ id: m.id, version: m.version, center, open: m.open })
    }
    if (!door && !blocksMovement(m)) continue
    const code = door ? 'd' : m.kind === 'window' ? m.open ? 'g' : 's' : 'w'
    const emit = (segment: Collider) => {
      if (door && m.open) openDoors.push(segment)
      else {
        colliders.push(segment)
        surfaces += code
      }
    }
    if (!view.masked) {
      emit([a.x, a.y, b.x, b.y])
      continue
    }
    visibleWallRuns(a, b, step, p => view.onWall(a, b, p), emit)
  }
  let terrain = scene.terrain
  if (terrain && !terrain.data) terrain = undefined
  if (terrain && view.masked) {
    if (frame.unchanged && previous?.player.terrain?.version === terrain.version) terrain = previous.player.terrain
    else {
      // Never send the private height array. Manual fog overrides even explored cells.
      const cells = heights(terrain).slice(), { cols } = maskSize(board)
      let any = false
      for (let i = 0; i < cells.length; i++) {
        if (!cells[i]) continue
        const a = cellOrigin(terrain, i)
        const x = (Math.max(0, a.x) + Math.min(board.width, a.x + terrain.size)) / 2
        const y = (Math.max(0, a.y) + Math.min(board.height, a.y + terrain.size)) / 2
        const v = view.visibility({ x, y })
        if (v >= 2 || (v === 1 && memory[Math.floor(y / step) * cols + Math.floor(x / step)] === '1')) any = true
        else cells[i] = 0
      }
      terrain = any ? { ...terrain, data: encodeHeights(cells) } : undefined
    }
  }
  const player: Scene = {
    ...scene,
    terrain,
    // Project only the visible glow, never the editable light or its handles.
    glows: scene.marks.filter(m => m.kind === 'light' && !m.open && view.visible(m.points[0]))
      .map(({ points: [a, b], color, opacity, beam }) => ({
        x: a.x, y: a.y, radius: distance(a, b), color, opacity: opacity ?? 1, ...(beam ? { beam } : {}),
      })),
    ...(doors.length ? { doors } : {}),
    ...(colliders.length ? { colliders, surfaces } : {}),
    ...(openDoors.length ? { openDoors } : {}),
    memory: '',
    pieces: view.pieces,
    marks: scene.marks.filter((m) => !privileged(m) && visibleMark(m, view.visible)),
    battle: {
      ids,
      known,
      ...turn,
      dice: '',
    },
  }
  return { player, ...frame }
}
