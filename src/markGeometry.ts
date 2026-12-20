import { getTemplatePointsInPixels } from './legacy/helpers/spellTemplates'
import { beamWidth, volumeOffset } from './spatial'
import type { Projection } from './projection'
import { groundHeight, type Terrain } from './terrain'
import { clamp, distance, isText, pivotOf, rotate, type Board, type Grid, type Mark, type Point } from './model'

const metrics = document.createElement('canvas').getContext('2d')!
export const fontSize = (m: Mark) => m.fontSize ?? m.width + 15
export function textLayout(m: Mark) {
  const size = fontSize(m), line = size * 1.35, pad = size * 0.4
  const font = `600 ${size}px system-ui`
  metrics.font = font
  const lines = m.text.split('\n')
  const width = Math.max(size, ...lines.map(s => metrics.measureText(s).width)) + pad * 2
  const height = line * lines.length + pad * 2
  const { x, y } = m.points[0]
  return { x: x - pad, y: y - size - pad, font, lines, width, height, pad, line }
}
export function conePoints(m: Mark) {
  const [a, b] = m.points
  return getTemplatePointsInPixels({
    id: m.id, type: 'cone', origin: a,
    rotation: Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI,
    params: { length: distance(a, b), angle: 60 },
    style: { color: m.color, opacity: 1, strokeWidth: m.width },
  }, { x: 1, y: 1 })
}
export function bounds(points: Point[]) {
  const xs = points.map(p => p.x), ys = points.map(p => p.y)
  const x = Math.min(...xs), y = Math.min(...ys)
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y }
}
function boxOf(m: Mark) {
  if (isText(m)) return textLayout(m)
  if (m.kind === 'circle' || m.kind === 'ring') {
    const [a, b] = m.points, r = distance(a, b)
    return { x: a.x - r, y: a.y - r, width: r * 2, height: r * 2 }
  }
  return bounds(m.kind === 'cone' ? conePoints(m) : m.points)
}
export const corners = [-1, 1].flatMap(x => [-1, 1].map(y => ({ x, y })))
export function markFrame(m: Mark, z: number) {
  const box = boxOf(m)
  const angle = m.rotation || 0
  const center = rotate({ x: box.x + box.width / 2, y: box.y + box.height / 2 }, pivotOf(m), angle)
  const pad = (isText(m) ? 0 : m.kind === 'beam' ? beamWidth(m) : m.width) / 2 + 5 / z
  const w = Math.max(13 / z, box.width / 2 + pad), h = Math.max(13 / z, box.height / 2 + pad)
  const at = (x: number, y: number) => rotate({ x: center.x + x, y: center.y + y }, center, angle)
  return { center, angle, w, h, handles: [...corners.map(p => at(p.x * w, p.y * h)), at(0, -h - 25 / z)] }
}
export function markHandle(m: Mark, client: Point, z: number, view: Projection, grid: Grid, touch = false, terrain?: Terrain) {
  const p = { x: client.x, y: client.y - volumeOffset(m, view, grid.size * z) }
  let best = touch ? 16 : 10, index = -1
  markFrame(m, z).handles.forEach((h, i) => {
    const d = distance(view.project(h, groundHeight(terrain, h)), p)
    if (d <= best) {
      best = d
      index = i
    }
  })
  return index
}
export function transformMark(m: Mark, start: Point, p: Point, handle: number, board: Board, snap: boolean): Mark {
  const box = boxOf(m), angle = m.rotation || 0
  const mid = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  const center = rotate(mid, pivotOf(m), angle)
  const next = { ...m }
  let dx = p.x - start.x, dy = p.y - start.y
  if (handle === 4) {
    const direction = (q: Point) => Math.atan2(q.y - center.y, q.x - center.x) * 180 / Math.PI
    const value = angle + direction(p) - direction(start)
    next.rotation = ((snap ? Math.round(value / 15) * 15 : value) % 360 + 360) % 360
    const moved = rotate(mid, pivotOf(m), next.rotation)
    dx = center.x - moved.x
    dy = center.y - moved.y
  } else if (handle >= 0) {
    // Scale in local axes, keeping the diagonally opposite corner fixed in world space.
    const dir = corners[handle]
    const delta = rotate({ x: dx, y: dy }, { x: 0, y: 0 }, -angle)
    const x = dir.x * delta.x, y = dir.y * delta.y
    const w = box.width, h = box.height
    const span = bounds(m.points)
    const maxX = span.width ? board.width / span.width : Infinity
    const maxY = span.height ? board.height / span.height : Infinity
    let sx = w ? Math.max(2, w + x) / w : 1, sy = h ? Math.max(2, h + y) / h : 1
    if (snap || isText(m) || ['cone', 'ring', 'circle'].includes(m.kind)) {
      sx = sy = clamp(1 + (w * x + h * y) / Math.max(1, w * w + h * h),
        2 / Math.max(w, h, 1), Math.min(maxX, maxY))
      if (isText(m)) {
        next.fontSize = clamp(fontSize(m) * sx, 6, 512)
        sx = sy = next.fontSize / fontSize(m)
      }
    } else {
      sx = Math.min(sx, maxX)
      sy = Math.min(sy, maxY)
    }
    next.points = m.points.map(q => ({ x: mid.x + (q.x - mid.x) * sx, y: mid.y + (q.y - mid.y) * sy }))
    const shift = rotate({ x: dir.x * w * (sx - 1) / 2, y: dir.y * h * (sy - 1) / 2 }, { x: 0, y: 0 }, angle)
    const moved = rotate(mid, pivotOf(next), angle)
    dx = center.x + shift.x - moved.x
    dy = center.y + shift.y - moved.y
  }
  const b = bounds(next.points)
  dx = clamp(dx, -b.x, board.width - b.x - b.width)
  dy = clamp(dy, -b.y, board.height - b.y - b.height)
  next.points = next.points.map(q => ({ x: clamp(q.x + dx, 0, board.width), y: clamp(q.y + dy, 0, board.height) }))
  return next
}
export function dimensions(m: Mark, grid: Grid) {
  const [a, b] = m.points
  const units = (n: number) => `${+(n * grid.distance / grid.size).toFixed(2)} ${grid.unit}`
  const r = distance(a, b)
  switch (m.kind) {
    case 'circle': return `半径 ${units(r)}`
    case 'ring': return `内径 ${units(r * 1.3)} · 外径 ${units(r * 2)}`
    case 'cone': return `${units(r)} · 60°`
    case 'beam': return `${units(r)} × ${units(beamWidth(m))}`
    case 'rect': return `${units(Math.abs(b.x - a.x))} × ${units(Math.abs(b.y - a.y))}`
    default: return ''
  }
}
