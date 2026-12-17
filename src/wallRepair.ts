import { distance, segmentDistance, walls, type Board, type Mark, type Point } from './model.ts'

type End = { wall: Mark; index: number; p: Point; other: Point; key: string }
export type Gap = {
  key: string
  kind: '端点' | '墙角' | 'T 形' | '门窗'
  ends: End[]
  target: Mark
  point: Point
  size: number
  review: boolean
}
const eps = 1e-7
const sub = (a: Point, b: Point) => ({ x: a.x - b.x, y: a.y - b.y })
const cross = (a: Point, b: Point) => a.x * b.y - a.y * b.x
const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y
const along = (p: Point, v: Point, t: number) => ({ x: p.x + t * v.x, y: p.y + t * v.y })
const solid = (m: Mark) => m.kind === 'wall' && !m.open

// Bound the cost of indexing long diagonals independently of map resolution.
function spatialIndex(lines: Mark[]) {
  let extent = 0
  for (const m of lines) for (const p of m.points) extent = Math.max(extent, p.x, p.y)
  const cell = Math.max(64, extent / 64)
  const buckets = new Map<number, Mark[]>()
  function visit(a: Point, b: Point, pad: number, fn: (key: number) => void) {
    for (let x = Math.floor((Math.min(a.x, b.x) - pad) / cell); x <= (Math.max(a.x, b.x) + pad) / cell; x++)
      for (let y = Math.floor((Math.min(a.y, b.y) - pad) / cell); y <= (Math.max(a.y, b.y) + pad) / cell; y++)
        fn(x * 100 + y)
  }
  for (const m of lines) visit(m.points[0], m.points[1], 0, key => {
    if (!buckets.has(key)) buckets.set(key, [])
    buckets.get(key)!.push(m)
  })
  return (a: Point, b: Point, pad: number) => {
    const found = new Set<Mark>()
    visit(a, b, pad, key => buckets.get(key)?.forEach(m => found.add(m)))
    return found
  }
}

function corner(a: End, b: End, limit: number) {
  const u = sub(a.p, a.other), v = sub(b.p, b.other), d = sub(b.p, a.p)
  const det = cross(u, v)
  if (Math.abs(det) > eps) {
    const t = cross(d, v) / det, s = cross(d, u) / det
    const point = along(a.p, u, t)
    if (t >= 0 && s >= 0 && distance(point, a.p) <= limit && distance(point, b.p) <= limit)
      return { point, kind: '墙角' as const }
  }
  // Slightly offset hand-drawn ends must face each other, not sit side by side.
  const gap = distance(a.p, b.p)
  if (dot(u, d) < 0.7 * distance(a.p, a.other) * gap || -dot(v, d) < 0.7 * distance(b.p, b.other) * gap) return
  return { point: along(a.p, d, 0.5), kind: '端点' as const }
}

function crosses([a, b]: Point[], [c, d]: Point[]) {
  const u = sub(b, a), v = sub(d, c)
  return cross(u, sub(c, a)) * cross(u, sub(d, a)) < -eps &&
    cross(v, sub(a, c)) * cross(v, sub(b, c)) < -eps
}

function breaksJunction(before: Point[], after: Point[], other: Point[]) {
  return other.some(p => segmentDistance(p, before[0], before[1]) <= eps &&
    segmentDistance(p, after[0], after[1]) > eps)
}

function overlaps([a, b]: Point[], [c, d]: Point[]) {
  const u = sub(b, a), v = sub(c, a), w = sub(d, a)
  if (Math.abs(cross(u, v)) > eps || Math.abs(cross(u, w)) > eps) return false
  const x = dot(u, v), y = dot(u, w)
  return Math.min(dot(u, u), Math.max(x, y)) > Math.max(0, Math.min(x, y)) + eps
}

export function detectGaps(marks: Mark[], board: Board, limit: number, tees: boolean) {
  const lines = marks.filter(m => walls.includes(m.kind) && m.points.length === 2 && distance(m.points[0], m.points[1]) > eps)
  const nearby = spatialIndex(lines)
  const ends = new Map<Mark, End[]>()
  const free = new Set<End>()
  for (const wall of lines) {
    const pair = wall.points.map((p, index) => ({
      wall, index, p, other: wall.points[1 - index], key: `${wall.id}:${index}`,
    }))
    ends.set(wall, pair)
    for (const e of pair) {
      if (!solid(wall)) continue
      // A junction can also be on the interior of another segment.
      if (![...nearby(e.p, e.p, eps)].some(m => m !== wall && segmentDistance(e.p, m.points[0], m.points[1]) <= eps))
        free.add(e)
    }
  }
  const gaps: Gap[] = []
  const counts = new Map<string, number>()
  for (const e of free) {
    const { p, wall } = e
    for (const target of nearby(p, p, limit)) {
      if (target === wall || (target.kind === 'wall' && target.open)) continue
      const [a, b] = target.points
      const size = segmentDistance(p, a, b)
      if (size > limit || size <= eps || crosses(wall.points, target.points)) continue
      const [first, last] = ends.get(target)!
      const closest = distance(p, a) <= distance(p, b) ? first : last
      const gap = distance(p, closest.p)
      let candidate: Gap | undefined
      if (gap <= limit && !solid(target)) {
        const v = sub(closest.p, p)
        if (dot(v, sub(p, e.other)) <= 0 || dot(v, sub(closest.other, closest.p)) < 0) continue
        candidate = { key: `${e.key}/${closest.key}`, ends: [e], target, point: closest.p, size: gap, kind: '门窗', review: true }
      } else if (gap <= limit && free.has(closest)) {
        const join = corner(e, closest, limit)
        if (join) {
          if (e.key > closest.key) continue
          candidate = { key: `${e.key}/${closest.key}`, ends: [e, closest], target, ...join, size: gap, review: false }
        }
      }
      if (!candidate && tees && solid(target)) {
        const v = sub(b, a), t = dot(sub(p, a), v) / dot(v, v)
        if (t <= 0 || t >= 1) continue
        const point = along(a, v, t), u = sub(p, e.other)
        if (dot(u, sub(point, p)) < 0.5 * size * distance(p, e.other)) continue
        candidate = { key: `${e.key}/${target.id}:T`, ends: [e], target, point, size, kind: 'T 形', review: false }
      }
      if (!candidate) continue
      const { point, ends: moving } = candidate
      if (point.x < 0 || point.y < 0 || point.x > board.width || point.y > board.height) continue
      if (moving.some(end => {
        const next = [end.other, point]
        for (const m of nearby(end.other, point, limit)) {
          if (m === end.wall || m === target || m === wall) continue
          if (overlaps(next, m.points) || breaksJunction(end.wall.points, next, m.points) ||
              (crosses(next, m.points) && !crosses(end.wall.points, m.points))) return true
        }
        return false
      })) continue
      for (const end of moving) counts.set(end.key, (counts.get(end.key) || 0) + 1)
      gaps.push(candidate)
    }
  }
  for (const g of gaps) g.review ||= g.ends.some(e => counts.get(e.key)! > 1)
  return gaps
}

// Validate the combined result too: independently valid snaps may compete or move a T's base.
export function repairedMarks(marks: Mark[], gaps: Gap[]) {
  const used = new Set<string>(), changed = new Map<Mark, Point[]>()
  for (const g of gaps) for (const e of g.ends) {
    if (used.has(e.key)) return
    used.add(e.key)
    const points = changed.get(e.wall) || [...e.wall.points]
    points[e.index] = g.point
    changed.set(e.wall, points)
  }
  for (const g of gaps) {
    const base = changed.get(g.target)
    if (g.kind === 'T 形' && base && segmentDistance(g.point, base[0], base[1]) > eps) return
  }
  const result = marks.map(m => changed.has(m) ? { ...m, points: changed.get(m)!, version: m.version + 1 } : m)
  const nearby = spatialIndex(result.filter(m => walls.includes(m.kind) && m.points.length === 2))
  const original = new Map(marks.map(m => [m.id, m]))
  for (const [wall, points] of changed) {
    if (distance(points[0], points[1]) <= eps) return
    for (const other of nearby(points[0], points[1], eps)) {
      if (wall.id === other.id) continue
      if (overlaps(points, other.points) ||
          (crosses(points, other.points) && !crosses(wall.points, original.get(other.id)!.points))) return
    }
  }
  return result
}
