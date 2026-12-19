import { clamp, distance, walls, type Collider, type Mark, type Point } from './model.ts'

const EPS = 1e-9
const ENDPOINT_TOL = 1e-4
const STANDOFF = 1.5

export function blocksSight(m: Pick<Mark, 'kind' | 'open'>): boolean {
  return walls.includes(m.kind) && !m.open
}

// Windows allow vision/light when open, but always block token movement.
export function blocksMovement(m: Pick<Mark, 'kind' | 'open'>): boolean {
  if (m.kind === 'window') return true
  return (m.kind === 'wall' || m.kind === 'door') && !m.open
}

export function wallColliders(marks: Pick<Mark, 'kind' | 'open' | 'points'>[]): Collider[] {
  const out: Collider[] = []
  for (const m of marks) {
    if (!blocksMovement(m) || m.points.length < 2) continue
    const [a, b] = m.points
    if (Math.hypot(b.x - a.x, b.y - a.y) > EPS) out.push([a.x, a.y, b.x, b.y])
  }
  return out
}

export function doorMidpoint(points: Point[]): Point {
  const [a, b = a] = points
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
}

// Use the same refined mask resolution for snapshots and transient client-side occlusion.
export function visibleWallRuns(a: Point, b: Point, step: number, visible: (p: Point) => boolean,
  emit: (segment: Collider) => void) {
  const count = Math.max(2, Math.ceil(distance(a, b) * 3 / step))
  let start: Point | undefined, end: Point | undefined
  for (let i = 0; i <= count; i++) {
    const p = { x: a.x + (b.x - a.x) * (i / count), y: a.y + (b.y - a.y) * (i / count) }
    const seen = visible(p)
    if (seen) {
      start ??= p
      end = p
    }
    if (!seen || i === count) {
      if (start && end && start !== end) emit([start.x, start.y, end.x, end.y])
      start = end = undefined
    }
  }
}

type Hit = { t: number; nx: number; ny: number }

function segmentHit(a: Point, b: Point, seg: Collider): Hit | null {
  const rx = b.x - a.x
  const ry = b.y - a.y
  const sx = seg[2] - seg[0]
  const sy = seg[3] - seg[1]
  const rxs = rx * sy - ry * sx
  if (rxs === 0) return null
  const qpx = seg[0] - a.x
  const qpy = seg[1] - a.y
  const t = (qpx * sy - qpy * sx) / rxs
  const u = (qpx * ry - qpy * rx) / rxs
  // A door may close on a token. Exclude the origin, but still block arrival on the line.
  if (t <= 0 || t > 1 || u < -ENDPOINT_TOL || u > 1 + ENDPOINT_TOL) return null
  const len = Math.hypot(sx, sy)
  if (len <= EPS) return null
  let nx = -sy / len
  let ny = sx / len
  const side = (a.x - seg[0]) * nx + (a.y - seg[1]) * ny
  if (side < 0 || (side === 0 && rx * nx + ry * ny > 0)) {
    nx = -nx
    ny = -ny
  }
  return { t, nx, ny }
}

export function pathBlocked(from: Point, to: Point, colliders: Collider[]): boolean {
  if (!colliders.length || (from.x === to.x && from.y === to.y)) return false
  for (const seg of colliders) {
    if (segmentHit(from, to, seg)) return true
  }
  return false
}

export type Waypoint = Point & { bypass?: boolean }

export function appendWaypoint(path: Waypoint[], pt: Point, colliders: Collider[], bypass = false) {
  const last = path[path.length - 1]
  if (last.x === pt.x && last.y === pt.y) return
  // Never simplify across an Alt transition: each flag describes the incoming segment.
  while (path.length >= 2 && !!path[path.length - 1].bypass === bypass &&
    (bypass || !pathBlocked(path[path.length - 2], pt, colliders))) path.pop()
  path.push({ x: pt.x, y: pt.y, bypass })
}

export function waypointsBlocked(points: Point[], colliders: Collider[], bypass?: Set<number>): boolean {
  if (!colliders.length || points.length < 2) return false
  for (let i = 1; i < points.length; i++) {
    if (!bypass?.has(i - 1) && pathBlocked(points[i - 1], points[i], colliders)) return true
  }
  return false
}

function clampPoint(p: Point, board?: { width: number; height: number }): Point {
  if (!board) return p
  return { x: clamp(p.x, 0, board.width), y: clamp(p.y, 0, board.height) }
}

export function resolveMove(
  from: Point,
  to: Point,
  colliders: Collider[],
  board?: { width: number; height: number },
  allowSlide = true,
): { point: Point; blocked: boolean; steps: Point[] } {
  let cur = from
  let target = clampPoint(to, board)
  if (!colliders.length) return { point: target, blocked: false, steps: [target] }
  let blocked = false
  const steps: Point[] = []
  for (let iter = 0; iter < 3; iter++) {
    const moveLen = distance(cur, target)
    if (moveLen <= 1e-6) return { point: cur, blocked, steps }
    let best: Hit | null = null
    for (const seg of colliders) {
      const hit = segmentHit(cur, target, seg)
      if (hit && (!best || hit.t < best.t)) best = hit
    }
    if (!best) {
      steps.push(target)
      return { point: target, blocked, steps }
    }
    blocked = true
    const dx = target.x - cur.x
    const dy = target.y - cur.y
    const cosTheta = Math.abs((dx / moveLen) * best.nx + (dy / moveLen) * best.ny)
    const backoff = cosTheta > 1e-3 ? STANDOFF / cosTheta : STANDOFF
    const safeT = Math.max(0, best.t - backoff / moveLen)
    let stop: Point = clampPoint({ x: cur.x + dx * safeT, y: cur.y + dy * safeT }, board)
    if (pathBlocked(cur, stop, colliders)) stop = cur
    if (distance(cur, stop) > 1e-4) steps.push(stop)
    if (!allowSlide) return { point: stop, blocked: true, steps }
    const remX = target.x - stop.x
    const remY = target.y - stop.y
    const dot = remX * best.nx + remY * best.ny
    const slideX = remX - dot * best.nx
    const slideY = remY - dot * best.ny
    if (Math.hypot(slideX, slideY) < 0.25) return { point: stop, blocked: true, steps }
    cur = stop
    target = clampPoint({ x: stop.x + slideX, y: stop.y + slideY }, board)
  }
  return { point: cur, blocked, steps }
}
