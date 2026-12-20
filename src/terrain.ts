import type { Board, Grid, Point } from './model.ts'

export const materials = { map: '取自地图', rock: '岩石', brick: '砖墙', stone: '砌石', wood: '木板', solid: '纯色' }
export type Terrain = {
  version: number
  size: number
  x: number
  y: number
  cols: number
  rows: number
  data: string
  material: keyof typeof materials
  patternScale?: number
  color: string
}
export const terrainBudget = 48000
export const maxCells = 100000

// The lattice is fixed on first paint. A later change to the movement grid must not move the art.
export function terrainGrid(board: Board, grid: Grid): Terrain {
  let size = grid.size
  const origin = (v: number) => v - Math.ceil(v / size) * size
  for (;;) {
    const x = origin(grid.x), y = origin(grid.y)
    const cols = Math.ceil((board.width - x) / size), rows = Math.ceil((board.height - y) / size)
    if (cols * rows <= maxCells)
      return { x, y, size, cols, rows, data: '', version: 0, material: 'map', color: '#887868' }
    size *= 2
  }
}

// Five low bits = half-cell elevation. High bits = raised corner (NW, NE, SE, SW).
// A plain square costs one ASCII character; only long runs and cut corners need escapes.
export function encodeHeights(cells: Uint8Array) {
  let data = ''
  for (let i = 0; i < cells.length;) {
    const v = cells[i], start = i++
    while (i < cells.length && cells[i] === v) i++
    const n = i - start
    const code = (v >> 5 ? '+' + (v >> 5) : '') + (v & 31).toString(32)
    const run = '!' + n.toString(36) + ':' + code
    data += run.length < code.length * n ? run : code.repeat(n)
  }
  return data
}

export function decodeHeights(data: string, length: number) {
  if (!Number.isInteger(length) || length < 1 || length > maxCells) return
  const cells = new Uint8Array(length)
  let i = 0
  for (let j = 0; j < data.length;) {
    let count = 1, corner = 0
    if (data[j] === '!') {
      const end = data.indexOf(':', ++j)
      if (end < j || end - j > 4 || !/^[0-9a-z]+$/.test(data.slice(j, end))) return
      count = parseInt(data.slice(j, end), 36)
      if (!count || i + count > length) return
      j = end + 1
    }
    if (data[j] === '+') {
      corner = Number(data[++j])
      if (!(corner >= 1 && corner <= 4)) return
      j++
    }
    if (j >= data.length || i >= length) return
    const h = parseInt(data[j++], 32)
    if (!Number.isFinite(h) || (corner && !h)) return
    cells.fill(h + corner * 32, i, i + count)
    i += count
  }
  return i === length ? cells : undefined
}

let last: { data: string; cells: Uint8Array } | undefined
export function heights(t: Terrain) {
  const n = t.cols * t.rows
  if (last?.data === t.data && last.cells.length === n) return last.cells
  const cells = decodeHeights(t.data, n) ?? new Uint8Array(n)
  last = { data: t.data, cells }
  return cells
}
export function cellAt(t: Terrain, p: Point) {
  const col = Math.floor((p.x - t.x) / t.size), row = Math.floor((p.y - t.y) / t.size)
  return col < 0 || col >= t.cols || row < 0 || row >= t.rows ? -1 : row * t.cols + col
}
export function cellOrigin(t: Terrain, i: number) {
  return { x: t.x + (i % t.cols) * t.size, y: t.y + Math.floor(i / t.cols) * t.size }
}
export function groundHeight(t: Terrain | undefined, p: Point) {
  if (!t?.data) return 0
  const i = cellAt(t, p), v = heights(t)[i]
  if (!v) return 0
  const corner = v >> 5
  if (corner) {
    const a = cellOrigin(t, i), u = (p.x - a.x) / t.size, w = (p.y - a.y) / t.size
    if ([false, u + w > 1, u < w, u + w < 1, u > w][corner]) return 0
  }
  return (v & 31) * t.size / 2
}

export function absoluteRoute<T extends Point & { elevation?: number }>(t: Terrain | undefined, points: T[], grid: Grid) {
  return t?.data ? points.map(p => ({ ...p, elevation: (p.elevation || 0) + groundHeight(t, p) / grid.size })) : points
}
