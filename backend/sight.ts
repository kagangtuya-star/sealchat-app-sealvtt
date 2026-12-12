import { breakIntersections, computeViewport, type Segment } from '../src/legacy/helpers/visibility.ts'
import {
  contains,
  distance,
  fogs,
  hits,
  maskSize,
  privileged,
  visibleMark,
  type Board,
  type Point,
  type Scene,
} from '../src/model.ts'

// The polygon never leaves the worker: a wall behind fog must not be discoverable
// by inspecting the client's copy of the scene.
export function sight(scene: Scene, board: Board) {
  const fog = scene.marks.filter((m) => fogs.includes(m.kind) && !m.open)
  const segments: Segment[] = scene.marks
    .filter((m) => ['wall', 'door', 'window'].includes(m.kind) && !m.open)
    .map(({ points: [a, b] }) => [
      [a.x, a.y],
      [b.x, b.y],
    ])
  const walls = scene.dynamic ? breakIntersections(segments) : []
  function field(p: Point, r: number, orientation = 0, angle = 360) {
    const poly = walls.length
      ? computeViewport([p.x, p.y], walls, [0, 0], [board.width, board.height]).map(([x, y]) => ({ x, y }))
      : []
    return (q: Point) => {
      const d = distance(p, q)
      if (!d) return true
      if (d > r || (walls.length && !contains(q, poly))) return false
      if (angle >= 360) return true
      const direction = (Math.atan2(q.y - p.y, q.x - p.x) * 180) / Math.PI + 90
      return Math.abs(((direction - orientation + 900) % 360) - 180) <= angle / 2
    }
  }
  const exposed = scene.pieces.filter((p) => !p.hidden)
  const eyes = scene.dynamic
    ? exposed.filter((p) => p.shareVision && p.sight).map((p) => field(p, p.sight * scene.grid.size, p.rotation, p.angle))
    : []
  const lights =
    scene.dynamic && scene.dark
      ? [
          ...exposed.filter((p) => p.lit && p.light).map((p) => field(p, p.light * scene.grid.size)),
          ...scene.marks
            .filter((m) => m.kind === 'light' && !m.open)
            .map(({ points: [a, b] }) => field(a, distance(a, b))),
        ]
      : []
  const dim =
    scene.dynamic && scene.dark
      ? exposed.filter((p) => p.lit && p.dim > p.light).map((p) => field(p, p.dim * scene.grid.size))
      : []
  function visibility(p: Point) {
    for (let i = fog.length - 1; i >= 0; i--) {
      if (!hits(fog[i], p)) continue
      if (fog[i].kind.startsWith('fog')) return 0
      break
    }
    if (!scene.dynamic) return 2
    if (!eyes.some((f) => f(p))) return 1
    if (!scene.dark || lights.some((f) => f(p))) return 2
    return dim.some((f) => f(p)) ? 3 : 1
  }
  const visible = (p: Point) => visibility(p) >= 2
  const pieces = exposed.filter(visible).map((t) => ({ ...t, bars: t.bars.filter((b) => !b.private) }))
  const ids = new Set(pieces.map((p) => p.id))
  return { visible, ids, pieces, visibility }
}

export function explore(scene: Scene, board: Board, update: boolean) {
  const view = sight(scene, board)
  let mask = '',
    memory = ''
  if (scene.dynamic || scene.marks.some((m) => fogs.includes(m.kind))) {
    const { step, cols, rows } = maskSize(board)
    for (let y = 0; y < rows; y++)
      for (let x = 0; x < cols; x++) {
        const v = view.visibility({ x: (x + 0.5) * step, y: (y + 0.5) * step })
        const known = scene.memory[y * cols + x] === '1' || (scene.dynamic && v >= 2)
        mask += v >= 2 ? String(v) : v === 1 && known ? '1' : '0'
        memory += known ? '1' : '0'
      }
    if (update && scene.dynamic) scene.memory = memory
  }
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
  const player: Scene = {
    ...scene,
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
  return { player, mask, view }
}
