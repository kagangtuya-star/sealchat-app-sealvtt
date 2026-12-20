import { clamp, type Collider } from './model.ts'
import { encodeHeights, heights, type Terrain } from './terrain.ts'

export type Brush = { level: number; width: number; action: 'set' | 'raise' | 'lower'; corner: number; tolerance: number }
export const defaultBrush = (): Brush => ({ level: 2, width: 1, action: 'set', corner: 1, tolerance: 38 })

export function brushCells(t: Terrain, center: number, mode: string, brush: Brush, visit: (i: number) => void) {
  const radius = mode === 'terrain' || mode === 'terrainErase' ? (brush.width - 1) / 2 : 0
  const x = center % t.cols, y = Math.floor(center / t.cols)
  for (let r = Math.max(0, y - radius); r <= Math.min(t.rows - 1, y + radius); r++)
    for (let c = Math.max(0, x - radius); c <= Math.min(t.cols - 1, x + radius); c++) visit(r * t.cols + c)
}

export function brushValue(original: number, mode: string, brush: Brush, level = brush.level) {
  if (mode === 'terrainPick') return original
  const prior = original & 31
  const value = mode === 'terrainErase' ? 0 : brush.action === 'set' ? level :
    clamp(prior + (brush.action === 'raise' ? level : -level), 0, 31)
  const corner = mode === 'terrainCut' ? brush.corner : brush.action !== 'set' ? original >> 5 : 0
  return value ? value + corner * 32 : 0
}

// Record crossings between neighbouring cell centres once, rather than testing
// every wall on every flood-fill step. East and south edges belong to this cell.
function barriers(t: Terrain, walls: Collider[]) {
  const blocked = new Uint8Array(t.cols * t.rows)
  for (const [x, y, u, v] of walls) {
    const a = (x - t.x) / t.size - .5, b = (y - t.y) / t.size - .5
    const dx = (u - x) / t.size, dy = (v - y) / t.size
    if (dy) for (let row = Math.ceil(Math.min(b, b + dy)); row <= Math.max(b, b + dy); row++) {
      const col = Math.floor(a + (row - b) * dx / dy)
      if (col >= 0 && col < t.cols) blocked[row * t.cols + col] |= 1
    }
    if (dx) for (let col = Math.ceil(Math.min(a, a + dx)); col <= Math.max(a, a + dx); col++) {
      const row = Math.floor(b + (col - a) * dy / dx)
      if (col >= 0 && col < t.cols) blocked[row * t.cols + col] |= 2
    }
  }
  return blocked
}

export function selectRegion(t: Terrain, colors: Uint8ClampedArray, walls: Collider[], tolerance: number, seed?: number) {
  const blocked = barriers(t, walls), count = t.cols * t.rows
  const queue: number[] = [], visited = new Uint8Array(count)
  function visit(i: number) {
    if (visited[i]) return
    visited[i] = 1
    if (seed !== undefined) {
      const a = seed * 4, b = i * 4
      if (Math.hypot(colors[a] - colors[b], colors[a + 1] - colors[b + 1], colors[a + 2] - colors[b + 2]) > tolerance) return
    }
    queue.push(i)
  }
  if (seed !== undefined) visit(seed)
  else for (let i = 0; i < count; i++)
    if (i < t.cols || i >= count - t.cols || i % t.cols === 0 || i % t.cols === t.cols - 1) visit(i)
  for (let k = 0; k < queue.length; k++) {
    const i = queue[k]
    if (i % t.cols && !(blocked[i - 1] & 1)) visit(i - 1)
    if (i % t.cols !== t.cols - 1 && !(blocked[i] & 1)) visit(i + 1)
    if (i >= t.cols && !(blocked[i - t.cols] & 2)) visit(i - t.cols)
    if (i + t.cols < count && !(blocked[i] & 2)) visit(i + t.cols)
  }
  if (seed !== undefined) return queue
  // Automatic mode proposes dark exterior rock, leaving enclosed rooms and water alone.
  return queue.filter(i => {
    const r = colors[4 * i], g = colors[4 * i + 1], b = colors[4 * i + 2]
    return colors[4 * i + 3] > 0 && r * .21 + g * .72 + b * .07 < tolerance && b - r < 20
  })
}

export function terrainStroke(t: Terrain, start: number, mode: string, brush: Brush, region?: number[]) {
  const original = heights(t), cells = original.slice()
  const x = start % t.cols, y = Math.floor(start / t.cols)
  let last = -1
  function set(i: number, level = brush.level) {
    cells[i] = brushValue(original[i], mode, brush, level)
  }
  return (end: number) => {
    if (end < 0 || last === end || (region && last >= 0)) return
    const u = end % t.cols, v = Math.floor(end / t.cols)
    if (region) {
      for (const i of region) set(i)
    } else if (mode === 'terrainRect' || mode === 'terrainStairs') {
      cells.set(original)
      const horizontal = Math.abs(u - x) >= Math.abs(v - y)
      const span = Math.max(Math.abs(u - x), Math.abs(v - y))
      for (let r = Math.min(y, v); r <= Math.max(y, v); r++) for (let c = Math.min(x, u); c <= Math.max(x, u); c++) {
        const step = Math.abs(horizontal ? c - x : r - y) + 1
        set(r * t.cols + c, mode === 'terrainStairs' ? Math.ceil(brush.level * step / (span + 1)) : brush.level)
      }
    } else {
      const a = last < 0 ? x : last % t.cols, b = last < 0 ? y : Math.floor(last / t.cols)
      const n = Math.max(1, Math.abs(u - a), Math.abs(v - b))
      for (let k = 1; k <= n; k++) {
        const cx = Math.round(a + (u - a) * k / n), cy = Math.round(b + (v - b) * k / n)
        brushCells(t, cy * t.cols + cx, mode, brush, set)
      }
    }
    last = end
    return { ...t, data: encodeHeights(cells) }
  }
}
