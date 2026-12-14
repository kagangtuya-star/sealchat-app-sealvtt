import { breakIntersections, computeViewport, type Segment } from '../src/legacy/helpers/visibility.ts'
import { blocksMovement, blocksSight, doorMidpoint } from '../src/collision.ts'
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
export function sight(scene: Scene, board: Board) {
  const enabled = scene.fogEnabled !== false
  const dynamic = enabled && scene.dynamic
  const fog = enabled ? scene.marks.filter((m) => fogs.includes(m.kind) && !m.open) : []
  const segments: Segment[] = scene.marks
    .filter(blocksSight)
    .map(({ points: [a, b] }) => [
      [a.x, a.y],
      [b.x, b.y],
    ])
  const walls = dynamic ? breakIntersections(segments) : []
  function field(p: Point, r: number, orientation = 0, angle = 360) {
    let poly:Point[] | undefined
    // Mask samples share scanlines. Reuse the polygon crossings for each row.
    const rows = new Map<number, number[]>()
    return (q: Point) => {
      const dx = q.x - p.x, dy = q.y - p.y
      if (!dx && !dy) return true
      if (dx * dx + dy * dy > r * r) return false
      if (walls.length) {
        poly ??= computeViewport([p.x, p.y], walls, [0, 0], [board.width, board.height]).map(([x, y]) => ({ x, y }))
        let crossings = rows.get(q.y)
        if (!crossings) {
          crossings = []
          for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
            const a = poly[i], b = poly[j]
            if ((a.y > q.y) !== (b.y > q.y))
              crossings.push(((b.x - a.x) * (q.y - a.y)) / (b.y - a.y) + a.x)
          }
          if (rows.size < 512) rows.set(q.y, crossings)
        }
        let inside = false
        for (let i = 0; i < crossings.length; i++) if (q.x < crossings[i]) inside = !inside
        if (!inside) return false
      }
      if (angle >= 360) return true
      const direction = (Math.atan2(q.y - p.y, q.x - p.x) * 180) / Math.PI + 90
      return Math.abs(((direction - orientation + 900) % 360) - 180) <= angle / 2
    }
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
  return { visible, ids, pieces, visibility, onWall, masked: dynamic || fog.length > 0 }
}

export function lightingFrame(scene: Scene, board: Board, tracking?: { mask: string; poses: Map<string, Point> }) {
  const { step, cols, rows } = maskSize(board)
  let left = 0, right = cols, top = 0, bottom = rows
  if (tracking) {
    left = cols
    top = rows
    right = bottom = 0
    const pieces = scene.pieces.map(p => {
      const pose = tracking.poses.get(p.id)
      if (!pose || p.hidden) return p
      const radius = Math.max(p.shareVision ? p.sight : 0, scene.dark && p.lit ? Math.max(p.light, p.dim) : 0) * scene.grid.size
      if (!radius) return p
      for (const q of [p, pose]) {
        left = Math.min(left, Math.max(0, Math.floor((q.x - radius) / step)))
        right = Math.max(right, Math.min(cols, Math.ceil((q.x + radius) / step)))
        top = Math.min(top, Math.max(0, Math.floor((q.y - radius) / step)))
        bottom = Math.max(bottom, Math.min(rows, Math.ceil((q.y + radius) / step)))
      }
      return { ...p, x: pose.x, y: pose.y }
    })
    scene = { ...scene, pieces }
  }
  const view = sight(scene, board)
  let mask = '',
    edges = '',
    memory = ''
  if (view.masked) {
    const base = tracking?.mask || ''
    for (let y = top; y < bottom; y++) {
      mask += base.slice(mask.length, y * cols + left)
      for (let x = left; x < right; x++) {
        const v = view.visibility({ x: (x + 0.5) * step, y: (y + 0.5) * step })
        const known = scene.memory[y * cols + x] === '1' || (scene.dynamic && v >= 2)
        mask += v >= 2 ? String(v) : v === 1 && known ? '1' : '0'
        if (!tracking) memory += known ? '1' : '0'
      }
    }
    if (tracking) {
      mask += base.slice(mask.length)
      memory = scene.memory
    }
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
  return { view, mask, edges, memory }
}

export function explore(scene: Scene, board: Board, update: boolean) {
  const { view, mask, edges, memory } = lightingFrame(scene, board)
  if (update && scene.dynamic && view.masked) scene.memory = memory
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
  const doors: DoorView[] = [], colliders: Collider[] = []
  const { step } = maskSize(board)
  for (const m of scene.marks) {
    const [a, b] = m.points
    if (!b) continue
    if (scene.allowPlayerDoors && m.kind === 'door') {
      const center = doorMidpoint(m.points)
      if (view.onWall(a, b, center)) doors.push({ id: m.id, version: m.version, center, open: m.open })
    }
    if (!blocksMovement(m)) continue
    if (!view.masked) {
      colliders.push([a.x, a.y, b.x, b.y])
      continue
    }
    // Send only contiguous visible samples at the refined mask resolution.
    const count = Math.max(2, Math.ceil(distance(a, b) * 3 / step))
    let start: Point | undefined, end: Point | undefined
    for (let i = 0; i <= count; i++) {
      const p = { x: a.x + (b.x - a.x) * (i / count), y: a.y + (b.y - a.y) * (i / count) }
      const seen = view.onWall(a, b, p)
      if (seen) {
        start ??= p
        end = p
      }
      if (!seen || i === count) {
        if (start && end && start !== end) colliders.push([start.x, start.y, end.x, end.y])
        start = end = undefined
      }
    }
  }
  const player: Scene = {
    ...scene,
    // Project only the visible glow, never the editable light or its handles.
    glows: scene.marks.filter(m => m.kind === 'light' && !m.open && view.visible(m.points[0]))
      .map(({ points: [a, b], color, opacity, beam }) => ({
        x: a.x, y: a.y, radius: distance(a, b), color, opacity: opacity ?? 1, ...(beam ? { beam } : {}),
      })),
    ...(doors.length ? { doors } : {}),
    ...(colliders.length ? { colliders } : {}),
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
  return { player, mask, edges, view }
}
