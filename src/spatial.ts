import { distance, pivotOf, rotate, type Grid, type Mark, type Point } from './model.ts'
import { raisedPoint, type Projection } from './projection.ts'

export type Waypoint3D = Point & { elevation?: number }
export function spatialDistance(points: Waypoint3D[], grid: Grid) {
  let horizontal = 0, total = 0
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i]
    const run = distance(a, b) / grid.size
    horizontal += run
    total += Math.hypot(run, (b.elevation ?? 0) - (a.elevation ?? 0))
  }
  const delta = (points.at(-1)?.elevation ?? 0) - (points[0]?.elevation ?? 0)
  const units = (v: number) => +(v * grid.distance).toFixed(2)
  return { horizontal: units(horizontal), delta: units(delta), total: units(total) }
}

export const solidNames: Record<string, string> = {
  circle: '球体', cone: '圆锥', ring: '环柱', rect: '长方体', beam: '射线柱',
}
export const beamWidth = (m: Mark) => Math.max(20, m.width * 6)
export const isVolume = (m: Mark, view: Projection) => !!view.rise && !!m.template && m.volume !== false
export const volumeOffset = (m: Mark, view: Projection, cell: number) =>
  isVolume(m, view) ? raisedPoint({ x: 0, y: 0 }, view, (m.elevation || 0) * cell).y : 0

// Geometric aid only: use the base centre and actual elevation, never the sprite
// bounds, clamped display height, or an inferred rule about cover.
export function volumeTest(m: Mark, grid: Grid) {
  const [a, b] = m.points, pivot = pivotOf(m)
  const length = distance(a, b), dx = b.x - a.x, dy = b.y - a.y
  const epsilon = 1e-7
  return (p: Waypoint3D & { hidden?: boolean }) => {
    if (p.hidden || length === 0) return false
    const q = m.rotation ? rotate(p, pivot, -m.rotation) : p
    const x = q.x - a.x, y = q.y - a.y
    const h = ((p.elevation || 0) - (m.elevation || 0)) * grid.size
    if (m.kind === 'circle') return Math.hypot(x, y, h) <= length + epsilon
    const along = (x * dx + y * dy) / length
    const across = (x * dy - y * dx) / length
    if (m.kind === 'cone') return along <= length * Math.sqrt(3) / 2 + epsilon &&
      Math.hypot(across, h) <= along / Math.sqrt(3) + epsilon
    if (h < -epsilon || h > (m.thickness ?? 1) * grid.size + epsilon) return false
    if (m.kind === 'beam') return along >= -epsilon && along <= length + epsilon && Math.abs(across) <= beamWidth(m) / 2 + epsilon
    if (m.kind === 'ring') {
      const radius = Math.hypot(x, y)
      return radius >= length * .65 - epsilon && radius <= length + epsilon
    }
    return m.kind === 'rect' && Math.abs(x - dx / 2) <= Math.abs(dx) / 2 + epsilon &&
      Math.abs(y - dy / 2) <= Math.abs(dy) / 2 + epsilon
  }
}

// The flat 60-degree template uses two slant lengths, not an axial length.
export function coneRim(a: Point, b: Point, view: Projection) {
  const dx = b.x - a.x, dy = b.y - a.y
  const mid = { x: a.x + dx * Math.sqrt(3) / 2, y: a.y + dy * Math.sqrt(3) / 2 }
  const r = distance(a, b) / 2
  return Array.from({ length: 40 }, (_, i) => {
    const angle = i * Math.PI / 20, s = Math.cos(angle) / 2
    return view.project({ x: mid.x - dy * s, y: mid.y + dx * s }, r * Math.sin(angle))
  })
}

function hull(points: Point[]) {
  const sorted = points.slice().sort((a, b) => a.x - b.x || a.y - b.y)
  function chain(list: Point[]) {
    const result: Point[] = []
    for (const p of list) {
      while (result.length > 1) {
        const a = result.at(-2)!, b = result.at(-1)!
        if ((b.x - a.x) * (p.y - a.y) > (p.x - a.x) * (b.y - a.y)) break
        result.pop()
      }
      result.push(p)
    }
    result.pop()
    return result
  }
  return [...chain(sorted), ...chain(sorted.reverse())]
}

// Panning changes only translation. Retain one projection per mark across pans,
// hover and ruler redraws, but invalidate even in-place changes to a live draft.
const volumes = new WeakMap<Mark, { key: string; paths: ReturnType<typeof buildVolume>; x: number; y: number }>()
export function volumePaths(m: Mark, view: Projection, z: number, grid: Grid) {
  const [a, b, c, d, x, y] = view.matrix, [p, q] = m.points
  const key = [a, b, c, d, grid.size, m.kind, m.width, m.rotation, m.elevation, m.thickness, p.x, p.y, q.x, q.y].join(':')
  let cached = volumes.get(m)
  if (cached?.key !== key) {
    cached = { key, paths: buildVolume(m, view, z, grid), x, y }
    volumes.set(m, cached)
  }
  return { ...cached.paths, dx: x - cached.x, dy: y - cached.y + cached.paths.dy }
}

// All paths are in CSS pixels. Picking uses the exact silhouette used to paint.
function buildVolume(m: Mark, view: Projection, z: number, grid: Grid) {
  const pivot = pivotOf(m)
  const [a, b] = m.points.slice(0, 2).map(p => m.rotation ? rotate(p, pivot, m.rotation) : p)
  const origin = view.project(a), r = distance(a, b) * z
  const outer = new Path2D(), wire = new Path2D(), guides = new Path2D()
  const move = (p: Path2D, q: Point) => p.moveTo(q.x, q.y)
  const line = (p: Path2D, q: Point) => p.lineTo(q.x, q.y)
  function polygon(p: Path2D, points: Point[]) {
    move(p, points[0])
    for (let i = 1; i < points.length; i++) line(p, points[i])
    p.closePath()
  }
  const dy = volumeOffset(m, view, grid.size * z)
  const height = (m.thickness ?? 1) * grid.size * z * view.lift
  const top = (p: Point) => ({ x: p.x, y: p.y - height })
  const ellipse = (path: Path2D, p: Point, rx: number, ry = rx * view.squash) => {
    path.moveTo(p.x + rx, p.y)
    path.ellipse(p.x, p.y, rx, ry, 0, 0, Math.PI * 2)
  }
  if (dy) {
    move(guides, origin)
    guides.lineTo(origin.x, origin.y - dy)
    ellipse(guides, { x: origin.x, y: origin.y - dy }, 5)
  }
  if (m.kind === 'circle') {
    ellipse(outer, origin, r, r)
    ellipse(wire, origin, r)
    ellipse(guides, origin, r * view.lift, r)
    const elevation = (m.elevation || 0) * grid.size * z
    if (elevation && Math.abs(elevation) < r)
      ellipse(guides, { x: origin.x, y: origin.y - dy }, Math.sqrt(r * r - elevation * elevation))
  } else if (m.kind === 'cone') {
    const rim = coneRim(a, b, view)
    polygon(outer, hull([origin, ...rim]))
    polygon(wire, rim)
    for (const i of [0, 10, 20, 30]) {
      move(guides, origin)
      line(guides, rim[i])
    }
  } else if (m.kind === 'ring') {
    const { x, y } = origin
    const inner = r * 0.65
    outer.ellipse(x, y, r, r * view.squash, 0, 0, Math.PI)
    outer.ellipse(x, y - height, r, r * view.squash, 0, Math.PI, Math.PI * 2)
    outer.closePath()
    // Only the overlap of the two inner openings is a through-hole.
    if (height < 2 * inner * view.squash) {
      const t = Math.asin(height / (2 * inner * view.squash))
      outer.moveTo(x + inner * Math.cos(t), y - height / 2)
      outer.ellipse(x, y - height, inner, inner * view.squash, 0, t, Math.PI - t)
      outer.ellipse(x, y, inner, inner * view.squash, 0, Math.PI + t, 2 * Math.PI - t)
      outer.closePath()
    }
    for (const radius of [r, inner]) {
      ellipse(wire, top(origin), radius)
      ellipse(guides, origin, radius)
    }
  } else {
    let base: Point[]
    if (m.kind === 'beam') {
      const angle = Math.atan2(b.y - a.y, b.x - a.x), half = beamWidth(m) / 2
      const x = -Math.sin(angle) * half, y = Math.cos(angle) * half
      base = [{ x: a.x + x, y: a.y + y }, { x: b.x + x, y: b.y + y },
        { x: b.x - x, y: b.y - y }, { x: a.x - x, y: a.y - y }].map(p => view.project(p))
      move(wire, top(origin))
      line(wire, top(view.project(b)))
      for (const side of [-1, 1]) {
        move(wire, top(view.project(b)))
        const length = Math.min(half, distance(a, b) / 3)
        line(wire, top(view.project({ x: b.x - length * Math.cos(angle + side * .6),
          y: b.y - length * Math.sin(angle + side * .6) })))
      }
    } else {
      const [p, q] = m.points
      base = [p, { x: q.x, y: p.y }, q, { x: p.x, y: q.y }]
        .map(v => view.project(rotate(v, pivot, m.rotation || 0)))
    }
    const roof = base.map(top)
    polygon(outer, hull([...base, ...roof]))
    polygon(wire, roof)
    polygon(guides, base)
    for (const p of base) {
      move(wire, p)
      line(wire, top(p))
    }
  }
  return { outer, wire, guides, dy }
}
