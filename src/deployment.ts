import { clamp, distance, type Grid, type Point } from './model.ts'

export type Numbering = 'off' | 'number' | 'letter'
export type Formation = 'stack' | 'random' | 'matrix' | 'line'
export type Placement = Point & { asset: string }
export type Deployment = {
  ids: string[]
  folderId?: string
  anchor: Point
  free: boolean
  hover: boolean
}
export type Layout = {
  mode: Formation
  columns: number
  gap: number
  angle: number
  radius: number
  seed: number
}

// All distances here are in cells. Rectangular steps on a hex grid skip the staggered row/column.
export function arrange(sizes: number[], at: Point, grid: Grid, board: { width: number; height: number },
  layout: Layout, snap: (p: Point, grid: Grid) => Point) {
  const { mode, columns, gap, angle, radius } = layout
  const unit = grid.size
  const locked = grid.snap && grid.type !== 'none'
  const anchor = snap(at, grid)
  // Use the renderer's actual hex pitch, including its rounding.
  const sx = locked && grid.type === 'hexHorizontal'
    ? (snap({ ...anchor, x: anchor.x + Math.sqrt(3) * unit }, grid).x - anchor.x) / unit : 1
  const sy = locked && grid.type === 'hexVertical'
    ? (snap({ ...anchor, y: anchor.y + Math.sqrt(3) * unit }, grid).y - anchor.y) / unit : 1
  const step = (n: number, stride: number) => locked ? Math.ceil((n - 1e-8) / stride) * stride : n
  const points = sizes.map(() => ({ x: 0, y: 0 }))
  let error = ''
  if (mode === 'matrix') {
    const cols = Math.max(1, Math.min(sizes.length, Math.round(columns)))
    const widths = Array<number>(cols).fill(0), heights = Array<number>(Math.ceil(sizes.length / cols)).fill(0)
    sizes.forEach((s, i) => {
      widths[i % cols] = Math.max(widths[i % cols], s)
      heights[Math.floor(i / cols)] = Math.max(heights[Math.floor(i / cols)], s)
    })
    const offsets = (a: number[], stride: number) => {
      let pos = 0
      return a.map((s, i) => i ? pos += step((s + a[i - 1]) / 2 + gap, stride) : 0)
    }
    const xs = offsets(widths, sx), ys = offsets(heights, sy)
    points.forEach((p, i) => { p.x = xs[i % cols]; p.y = ys[Math.floor(i / cols)] })
  } else if (mode === 'line') {
    // At arbitrary angles, snap the anchor but keep the line straight.
    const rad = angle * Math.PI / 180
    let pos = 0
    points.forEach((p, i) => {
      if (i) pos += step((sizes[i - 1] + sizes[i]) / 2 + gap, angle % 180 === 0 ? sx : angle % 90 === 0 ? sy : 1)
      p.x = pos * Math.cos(rad)
      p.y = pos * Math.sin(rad)
    })
  } else if (mode === 'random') {
    let seed = layout.seed
    const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296)
    const placed: number[] = []
    for (const i of sizes.map((_, i) => i).sort((a, b) => sizes[b] - sizes[a])) {
      let ok = false
      for (let j = 0; j < 300 && !ok; j++) {
        const r = Math.sqrt(rand()) * radius, a = rand() * Math.PI * 2
        const q = snap({ x: anchor.x + r * unit * Math.cos(a), y: anchor.y + r * unit * Math.sin(a) }, grid)
        const p = points[i] = { x: (q.x - anchor.x) / unit, y: (q.y - anchor.y) / unit }
        ok = Math.hypot(p.x, p.y) <= radius + 1e-7 &&
          placed.every(k => distance(p, points[k]) + 1e-7 >= (sizes[i] + sizes[k]) / 2 + gap)
      }
      if (!ok) error = '空间不足，请增大随机半径或减小间距'
      placed.push(i)
    }
  }
  // Translate the whole formation, never clamp individual pieces onto the same edge cell.
  for (const axis of ['x', 'y'] as const) {
    const lo = Math.min(...points.map((p, i) => p[axis] - sizes[i] / 2))
    const hi = Math.max(...points.map((p, i) => p[axis] + sizes[i] / 2))
    const limit = (axis === 'x' ? board.width : board.height) / unit
    const stride = axis === 'x' ? sx : sy
    const origin = anchor[axis] / unit
    const center = mode === 'random' ? 0 : -(lo + hi) / 2
    const min = -lo - origin, max = limit - hi - origin
    const begin = locked ? Math.ceil(min / stride - 1e-8) * stride : min
    const end = locked ? Math.floor(max / stride + 1e-8) * stride : max
    if (begin > end + 1e-7) error = '编队超出地图，请调整排列或间距'
    const shift = clamp(locked ? Math.round(center / stride) * stride : center, begin, end)
    for (const p of points) p[axis] = (p[axis] + origin + shift) * unit
  }
  return { points, error }
}
