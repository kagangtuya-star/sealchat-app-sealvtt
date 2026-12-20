import type { Board, Collider, Point } from './model.ts'
import type { Projection } from './projection.ts'
import { cellAt, cellOrigin, groundHeight, heights, type Terrain } from './terrain.ts'

export type Top = { points: Point[]; h: number }
export type Side = { a: Point; b: Point; h: number; low: number }
type Mesh = { tops: Top[]; sides: Side[] }
const mix = (a: Point, b: Point, t: number) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })

// Clip convex footprints to board edges, or to the half-plane in front of a figure.
export function clipPolygon(points: Point[], depth: (p: Point) => number) {
  const result: Point[] = []
  let a = points[points.length - 1]
  for (const b of points) {
    const u = depth(a), v = depth(b)
    if ((u < 0) !== (v < 0)) result.push(mix(a, b, u / (u - v)))
    if (v >= 0) result.push(b)
    a = b
  }
  return result
}

export function footprint(t: Terrain, board: Board, i: number, corner: number, cols = 1, rows = 1) {
  const { x, y } = cellOrigin(t, i), u = x + cols * t.size, v = y + rows * t.size
  let points = [{ x, y }, { x: u, y }, { x: u, y: v }, { x, y: v }]
  if (corner) points.splice((corner + 1) % 4, 1)
  if (x < 0) points = clipPolygon(points, p => p.x)
  if (y < 0) points = clipPolygon(points, p => p.y)
  if (u > board.width) points = clipPolygon(points, p => board.width - p.x)
  if (v > board.height) points = clipPolygon(points, p => board.height - p.y)
  return points
}

const chunk = 24
function buildChunk(t: Terrain, board: Board, left: number, top: number): Mesh {
  const cells = heights(t), used = new Uint8Array(chunk * chunk)
  const right = Math.min(left + chunk, t.cols), bottom = Math.min(top + chunk, t.rows)
  const tops: Top[] = [], sides: Side[] = []
  const tails = new Map<string, Side>()
  for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) {
    const i = y * t.cols + x, v = cells[i]
    if (!v) continue
    const corner = v >> 5, h = (v & 31) * t.size / 2
    const k = (y - top) * chunk + x - left
    if (!used[k]) {
      let w = 1, r = 1
      if (!corner) {
        while (x + w < right && !used[k + w] && cells[i + w] === v) w++
        rows: while (y + r < bottom) {
          for (let j = 0; j < w; j++)
            if (used[k + r * chunk + j] || cells[i + r * t.cols + j] !== v) break rows
          r++
        }
        for (let j = 0; j < r; j++) used.fill(1, k + j * chunk, k + j * chunk + w)
      }
      const points = footprint(t, board, i, corner, w, r)
      if (points.length >= 3) tops.push({ points, h })
    }
    const points = footprint(t, board, i, corner)
    for (let j = 0; j < points.length; j++) {
      const a = points[j], b = points[(j + 1) % points.length]
      const dx = b.x - a.x, dy = b.y - a.y
      if (!dx && !dy) continue
      const p = { x: (a.x + b.x) / 2 + dy * 1e-5, y: (a.y + b.y) / 2 - dx * 1e-5 }
      const low = p.x < 0 || p.y < 0 || p.x >= board.width || p.y >= board.height ? 0 : groundHeight(t, p)
      if (low >= h) continue
      const key = `${Math.sign(dx)},${Math.sign(dy)},${dx ? a.y : a.x},${h},${low}`
      const prev = tails.get(key)
      if (prev && prev.b.x === a.x && prev.b.y === a.y) prev.b = b
      else if (prev && prev.a.x === b.x && prev.a.y === b.y) prev.a = a
      else {
        const side = { a, b, h, low }
        sides.push(side)
        tails.set(key, side)
      }
    }
  }
  return { tops, sides }
}

let cached: { key: string; data: string; mesh: Mesh; chunks: Map<number, Mesh>; cells: Uint8Array } | undefined
export function terrainMesh(t: Terrain, board: Board) {
  const key = [board.width, board.height, t.size, t.x, t.y, t.cols, t.rows].join(':')
  const prev = cached?.key === key ? cached : undefined
  if (prev?.data === t.data) return prev.mesh
  const cells = heights(t), chunks = new Map<number, Mesh>(), mesh: Mesh = { tops: [], sides: [] }
  for (let y = 0; y < t.rows; y += chunk) for (let x = 0; x < t.cols; x += chunk) {
    const id = y * t.cols + x
    let part = prev?.chunks.get(id)
    // Compare the one-cell halo too: an edit next door can expose a side.
    if (part && prev) {
      outer: for (let r = Math.max(0, y - 1); r < Math.min(t.rows, y + chunk + 1); r++) {
        for (let c = Math.max(0, x - 1); c < Math.min(t.cols, x + chunk + 1); c++) {
          const i = r * t.cols + c
          if (cells[i] !== prev.cells[i]) { part = undefined; break outer }
        }
      }
    }
    part ??= buildChunk(t, board, x, y)
    chunks.set(id, part)
    mesh.tops.push(...part.tops)
    mesh.sides.push(...part.sides)
  }
  cached = { key, data: t.data, mesh, chunks, cells }
  return mesh
}

// Walk the orthographic ray from the highest possible top to the floor. Each
// interval between grid crossings intersects at most one (possibly cut) cell.
export function terrainPoint(t: Terrain | undefined, board: Board, view: Projection, screen: Point) {
  const flat = view.unproject(screen)
  if (!t?.data || !view.lift) return flat
  const size = t.size, max = 15.5 * size, high = view.unproject(screen, max)
  const dx = (high.x - flat.x) / max, dy = (high.y - flat.y) / max
  let near = max, far = 0
  function bound(p: number, d: number, limit: number) {
    if (Math.abs(d) < 1e-12) return p >= 0 && p < limit
    const a = -p / d, b = (limit - p) / d
    near = Math.min(near, Math.max(a, b))
    far = Math.max(far, Math.min(a, b))
    return near > far
  }
  if (!bound(flat.x, dx, board.width) || !bound(flat.y, dy, board.height)) return flat
  const cells = heights(t)
  const eps = size * 1e-8
  while (near - far > eps) {
    const x = flat.x + dx * (near - eps), y = flat.y + dy * (near - eps)
    const col = Math.floor((x - t.x) / size), row = Math.floor((y - t.y) / size)
    const a = t.x + col * size, b = t.y + row * size
    const nextX = Math.abs(dx) < 1e-12 ? -Infinity : (a + (dx < 0 ? size : 0) - flat.x) / dx
    const nextY = Math.abs(dy) < 1e-12 ? -Infinity : (b + (dy < 0 ? size : 0) - flat.y) / dy
    const next = Math.max(far, nextX, nextY)
    const v = cells[row * t.cols + col], corner = v >> 5
    let start = Math.min(near, (v & 31) * size / 2), end = next
    if (corner && start > end) {
      // Signed distance to the diagonal is linear in ray height.
      const sx = corner === 1 || corner === 4 ? -1 : 1, sy = corner <= 2 ? -1 : 1
      const offset = sx * (flat.x - a - size / 2) + sy * (flat.y - b - size / 2)
      const slope = sx * dx + sy * dy
      if (Math.abs(slope) < 1e-12) {
        if (offset < 0) start = end
      } else if (slope > 0) end = Math.max(end, -offset / slope)
      else start = Math.min(start, -offset / slope)
    }
    if (start > end) {
      // A side belongs to the higher cell, including at a clipped board edge.
      if (start === (v & 31) * size / 2) {
        const p = view.unproject(screen, start)
        if (p.x >= 0 && p.x < board.width && p.y >= 0 && p.y < board.height && groundHeight(t, p) === start) return p
      }
      const h = start - Math.min(eps, (start - end) / 2)
      return { x: flat.x + dx * h, y: flat.y + dy * h }
    }
    near = Math.min(near - eps, next)
  }
  return flat
}

export function wallGround(t: Terrain | undefined, p: Point) {
  if (!t?.data) return 0
  const e = t.size * 1e-6
  return Math.max(...[-e, e].flatMap(dx => [-e, e].map(dy => groundHeight(t, { x: p.x + dx, y: p.y + dy }))))
}

export function wallRuns(t: Terrain | undefined, segment: Collider) {
  if (!t?.data) return [{ segment, h: 0 }]
  const [x, y, u, v] = segment
  const splits = [0, 1]
  function cross(a: number, b: number, origin: number) {
    if (a === b) return
    const step = t!.size
    for (let i = Math.floor((Math.min(a, b) - origin) / step) + 1; origin + i * step < Math.max(a, b); i++)
      splits.push((origin + i * step - a) / (b - a))
  }
  cross(x, u, t.x)
  cross(y, v, t.y)
  splits.sort((a, b) => a - b)
  const point = (k: number) => mix({ x, y }, { x: u, y: v }, k)
  const cells = heights(t)
  for (let j = splits.length - 1; j > 0; j--) {
    const p = point((splits[j] + splits[j - 1]) / 2), i = cellAt(t, p), corner = cells[i] >> 5
    if (!corner) continue
    const a = cellOrigin(t, i), sign = corner % 2 ? 1 : -1
    const k = (a.x - x + sign * (a.y - y) + (sign === 1 ? t.size : 0)) / (u - x + sign * (v - y))
    if (k > splits[j - 1] && k < splits[j]) splits.splice(j, 0, k)
  }
  const runs: { segment: Collider; h: number }[] = []
  for (let j = 1; j < splits.length; j++) {
    if (splits[j] - splits[j - 1] < 1e-8) continue
    const a = point(splits[j - 1]), b = point(splits[j])
    const h = wallGround(t, mix(a, b, .5)), last = runs[runs.length - 1]
    if (last?.h === h) { last.segment[2] = b.x; last.segment[3] = b.y }
    else runs.push({ segment: [a.x, a.y, b.x, b.y], h })
  }
  return runs
}

// Source arrays are immutable visibility snapshots. Never reuse a GM's runs
// for a different audience, even if their height maps happen to be identical.
export function wallProjector<T extends { segment: Collider }>() {
  let last: { source: T[]; mesh: Mesh; runs: (T & { h: number })[] } | undefined
  return (source: T[], t: Terrain, board: Board) => {
    const mesh = terrainMesh(t, board)
    if (last?.source === source && last.mesh === mesh) return last.runs
    const runs = source.flatMap(item => wallRuns(t, item.segment).map(run => ({ ...item, ...run })))
    last = { source, mesh, runs }
    return runs
  }
}
