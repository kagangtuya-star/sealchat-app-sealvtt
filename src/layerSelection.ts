import { clamp, distance, segmentDistance, walls, type Board, type Mark, type Point } from './model.ts'

export const inLayer = (m: Mark, layer: string) =>
  layer === 'wall' ? walls.includes(m.kind) : layer === 'light' && m.kind === 'light'

export const inside = (p: Point, a: Point, b: Point) =>
  (p.x - a.x) * (p.x - b.x) <= 0 && (p.y - a.y) * (p.y - b.y) <= 0

export function inSelectionBox(m: Mark, start: Point, end: Point) {
  const [a, b] = m.points
  if (m.kind === 'light') return inside(a, start, end)
  if (start.x <= end.x) return inside(a, start, end) && inside(b, start, end)

  // Intersect the segment's parameter interval with each axis of the crossing box.
  let enter = 0, exit = 1
  for (const axis of ['x', 'y'] as const) {
    const delta = b[axis] - a[axis]
    const u = start[axis] - a[axis], v = end[axis] - a[axis]
    if (!delta) {
      if (u * v > 0) return false
      continue
    }
    enter = Math.max(enter, Math.min(u / delta, v / delta))
    exit = Math.min(exit, Math.max(u / delta, v / delta))
    if (enter > exit) return false
  }
  return true
}

const samePoint = (a: Point, b: Point) => a.x === b.x && a.y === b.y
export const joinedWalls = (marks: Mark[], joint: Point) =>
  marks.filter(m => inLayer(m, 'wall') && m.points.some(p => samePoint(p, joint)))

export function layerHit(marks: Mark[], p: Point, z: number, touch = false) {
  let hit: Mark | undefined, best = Infinity
  for (const m of marks) {
    const [a, b] = m.points
    const light = m.kind === 'light'
    const d = (light ? distance(p, a) : segmentDistance(p, a, b)) * z
    if (d <= best && d <= (touch ? 18 : light ? 13 : 8)) {
      hit = m
      best = d
    }
  }
  return hit
}

export type LayerChange = { move: Point } | { endpoint: number; point: Point } |
  { joint: Point; point: Point } | { scale: number } | { dash: string } |
  { radius: number } | { color: string } | { kind: string } | { open: boolean } | { remove: true }

// Constrain the whole group together. A light's second point encodes radius, not a board position.
export function groupDelta(marks: Mark[], delta: Point, board: Board) {
  let { x, y } = delta
  for (const m of marks) {
    for (const p of m.kind === 'light' ? [m.points[0]] : m.points) {
      x = clamp(x, Math.min(0, -p.x), Math.max(0, board.width - p.x))
      y = clamp(y, Math.min(0, -p.y), Math.max(0, board.height - p.y))
    }
  }
  return { x, y }
}

export function transformedPoints(m: Mark, change: LayerChange) {
  if ('move' in change) return m.points.map(p => ({ x: p.x + change.move.x, y: p.y + change.move.y }))
  if ('endpoint' in change) return m.points.map((p, i) => i === change.endpoint ? change.point : p)
  if ('joint' in change) return m.points.map(p => samePoint(p, change.joint) ? change.point : p)
  if ('scale' in change) {
    const [a, b] = m.points
    return [a, { x: a.x + (b.x - a.x) * change.scale, y: a.y + (b.y - a.y) * change.scale }]
  }
  if ('radius' in change) {
    const [a, b] = m.points
    const angle = Math.atan2(b.y - a.y, b.x - a.x)
    return [a, { x: a.x + change.radius * Math.cos(angle), y: a.y + change.radius * Math.sin(angle) }]
  }
  return m.points
}
