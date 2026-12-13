import { defaultGrid, walls, type Board, type Mark, type Point } from './model.ts'

type Size = Pick<Board, 'width' | 'height'>
type Segment = Pick<Mark, 'kind' | 'open' | 'points'>
export const wallFormat = 'sealchat-walls'
export const maxWallFile = 64 * 1024 * 1024

export function exportWalls({ width, height }: Size, marks: Mark[]) {
  return JSON.stringify({
    format: wallFormat, version: 1, units: 'pixels', width, height,
    walls: marks.filter(m => walls.includes(m.kind)).map(({ kind, open, points }) => ({
      kind, open, points: points.map(({ x, y }) => [x, y]),
    })),
  }, null, 2)
}

function point(p: any): Point {
  const x = Array.isArray(p) ? p[0] : p?.x
  const y = Array.isArray(p) ? p[1] : p?.y
  if (!Number.isFinite(x) || !Number.isFinite(y)) throw Error('坐标必须是有限数值')
  return { x, y }
}

// Clip exported lines to the crop, without bending diagonal walls along its edges.
function clip(a: Point, b: Point, board: Size) {
  let start = 0, end = 1
  for (const [v, d, max] of [[a.x, b.x - a.x, board.width], [a.y, b.y - a.y, board.height]]) {
    if (!d) {
      if (v < 0 || v > max) return
      continue
    }
    const t0 = -v / d, t1 = (max - v) / d
    start = Math.max(start, Math.min(t0, t1))
    end = Math.min(end, Math.max(t0, t1))
  }
  if (end <= start) return
  const at = (t: number) => ({
    x: Math.min(board.width, Math.max(0, a.x + (b.x - a.x) * t)),
    y: Math.min(board.height, Math.max(0, a.y + (b.y - a.y) * t)),
  })
  return [start ? at(start) : a, end === 1 ? b : at(end)]
}

export function readWallJSON(text: string) {
  if (text.length > maxWallFile) throw Error('文件超过 64 MiB')
  let data
  try { data = JSON.parse(text.trim()) } catch { throw Error('无法解析 JSON，请检查格式') }
  if (!data || typeof data !== 'object') throw Error('缺少墙体数据')
  return data
}

export function parseWalls(text: string, board: Size, objects = true) {
  return parseData(readWallJSON(text), board, objects)
}

function parseData(data: any, board: Size, objects: boolean) {
  const dd = 'line_of_sight' in data || 'portals' in data || 'objects_line_of_sight' in data
  const origin = dd && data.resolution?.map_origin != null ? point(data.resolution.map_origin) : { x: 0, y: 0 }
  if (!dd && ((data.format !== undefined && data.format !== wallFormat) ||
    (data.version !== undefined && data.version !== 1))) throw Error('不支持的墙体格式或版本')
  if (!dd && data.units !== undefined && !['normalized', 'pixels'].includes(data.units)) throw Error('未知坐标单位')
  const size = dd ? point(data.resolution?.map_size)
    : data.units === 'normalized' ? { x: 1, y: 1 }
    : data.width === undefined && data.height === undefined ? { x: board.width, y: board.height }
    : point([data.width, data.height])
  if (size.x <= 0 || size.y <= 0) throw Error('地图宽高必须大于零')
  const items: Segment[] = []
  let skipped = 0, clipped = 0
  function convert(raw: unknown) {
    const p = point(raw)
    const q = point([(p.x - origin.x) * (board.width / size.x), (p.y - origin.y) * (board.height / size.y)])
    if (!dd && (p.x < 0 || p.y < 0 || p.x > size.x || p.y > size.y)) throw Error('墙体坐标超出源地图范围')
    return q
  }
  function path(points: any, kind = 'wall', open = false) {
    if (!walls.includes(kind) || typeof open !== 'boolean') throw Error('墙体类型或开关状态无效')
    if (!Array.isArray(points) || points.length < 2) throw Error('每条路径至少需要两个点')
    let a = convert(points[0])
    for (let i = 1; i < points.length; i++) {
      const b = convert(points[i])
      const line = clip(a, b, board)
      if (!line || (line[0].x === line[1].x && line[0].y === line[1].y)) skipped++
      else {
        if (line[0] !== a || line[1] !== b) clipped++
        items.push({ kind, open, points: line })
        if (items.length > 10000) throw Error('预览最多支持 10000 段')
      }
      a = b
    }
  }
  if (dd) {
    for (const key of ['line_of_sight', 'objects_line_of_sight', 'portals']) {
      if (data[key] !== undefined && !Array.isArray(data[key])) throw Error(`${key} 必须是数组`)
    }
    for (const line of data.line_of_sight || []) path(line)
    if (objects) for (const line of data.objects_line_of_sight || []) path(line)
    for (const door of data.portals || []) {
      if (typeof door?.closed !== 'boolean' || door.bounds?.length !== 2) throw Error('门的边界或开关状态无效')
      const kind = walls.includes(door.sealchat_kind) ? door.sealchat_kind : door.closed ? 'door' : 'window'
      path(door.bounds, kind, !door.closed)
    }
  } else {
    const list = Array.isArray(data) ? data : data.walls
    if (!Array.isArray(list)) throw Error('缺少 walls 数组')
    for (const item of list) path(Array.isArray(item) ? item : item?.points, item?.kind, item?.open)
  }
  return { items, dd, hasObjects: dd && !!data.objects_line_of_sight?.length, skipped, clipped }
}

export function mapGeometry(data: any, board: Size) {
  const resolution = data.resolution
  const extent = point(resolution?.map_size)
  const origin = point(resolution.map_origin ?? [0, 0])
  const size = board.width / extent.x
  if (extent.y <= 0 || !Number.isFinite(size) || size < 8 || size > 1024) throw Error('地图网格尺寸无效，需为 8 到 1024 像素')
  const { items } = parseData({ line_of_sight: [], ...data }, board, true)
  if (items.length > 350) throw Error(`共 ${items.length} 段墙体，超过单次导入上限 350 段`)
  return {
    grid: { ...defaultGrid, size, x: -(origin.x % 1) * size, y: -(origin.y % 1) * size },
    walls: items,
  }
}

export function ddDocument(board: Board, items: Segment[], image: string) {
  const { size, x, y } = board.grid
  const origin = { x: (1 - (x % size) / size) % 1, y: (1 - (y % size) / size) % 1 }
  const toGrid = (p: Point) => ({ x: origin.x + p.x / size, y: origin.y + p.y / size })
  const lines: Point[][] = []
  const portals = []
  for (const { kind, points, open } of items) {
    const bounds = points.map(toGrid)
    if (kind === 'wall' && !open) lines.push(bounds)
    else {
      const [a, b] = bounds
      portals.push({
        position: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
        bounds, rotation: Math.atan2(b.y - a.y, b.x - a.x), closed: !open,
        freestanding: false, sealchat_kind: kind,
      })
    }
  }
  return {
    format: 0.3,
    resolution: { map_origin: origin, map_size: { x: board.width / size, y: board.height / size }, pixels_per_grid: size },
    line_of_sight: lines, objects_line_of_sight: [], portals,
    environment: { baked_lighting: false, ambient_light: 'ffffffff' }, lights: [], image,
  }
}
