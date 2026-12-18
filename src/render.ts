import {
  getCellPixelSize,
  getCellLocation,
  getCellCorners,
  getNearestCellCoordinates,
  gridDistance,
} from './legacy/helpers/grid'
import { beamWidth, conePoints, corners, dimensions, markFrame, textLayout } from './markGeometry'
import { doorMidpoint } from './collision'
import { image, url } from './assets'
import icons from './icons.json'
import {
  clamp,
  distance,
  effects,
  type Effect,
  fogs,
  isText,
  pivotOf,
  privileged,
  maskSize,
  walls,
  type DoorView,
  type State,
  type Point,
  type Grid,
  type Mark,
  type Piece,
  type Weather,
} from './model'

export type Layer = 'play' | 'wall' | 'light' | 'fog'
export const layerOf = (tool: string): Layer =>
  tool === 'wall' || tool === 'light' || tool === 'fog' ? tool : 'play'
export type Camera = Point & { z: number }
type Ctx = CanvasRenderingContext2D
export type Overlay = {
  layer?: Layer
  selected: string[]
  layerIds: string[]
  layerDraft?: Mark[]
  selectedMark?: string
  handles?: boolean
  drag: Record<string, Point & { size?: number }>
  committing: Record<string, Point & { size?: number; version: number }>
  draft?: Mark
  pending: Mark[]
  editing?: Mark
  style?: Mark
  measure: Point[]
  box?: Point[]
  grid?: Grid
  // The GM's unsaved weather, previewed only on their own screen.
  weather?: Weather
  live: { moving: any[]; signals: any[]; mask?: string; edges?: string }
  destination?: Point
  blocked?: boolean
  cursors: boolean
  hover: string
  hoverDoor?: string
  local?: Point
  // The token whose bars and captions the HUD currently replaces.
  hud?: string
}
function geometry(grid: Grid) {
  const type = grid.type === 'none' ? 'square' : grid.type
  const g = {
    type,
    size: { x: 1, y: 1 },
    measurement: {
      type: type !== 'square' && grid.metric !== 'euclidean' ? ('manhattan' as const) : grid.metric,
      scale: grid.unit,
    },
    inset: { topLeft: { x: 0, y: 0 }, bottomRight: { x: 1, y: 1 } },
  }
  return { g, cell: getCellPixelSize(g, grid.size, grid.size) }
}
export function snap(p: Point, grid: Grid) {
  if (!grid.snap || grid.type === 'none') return p
  const { g, cell } = geometry(grid)
  const coord = getNearestCellCoordinates(g, p.x - grid.x, p.y - grid.y, cell)
  const v = getCellLocation(g, coord.x, coord.y, cell)
  return { x: v.x + grid.x, y: v.y + grid.y }
}
export function measure(points: Point[], grid: Grid) {
  const { g, cell } = geometry(grid)
  const at = (p: Point) => ({ x: p.x - grid.x, y: p.y - grid.y })
  let total = 0
  for (let i = 1; i < points.length; i++)
    total +=
      grid.type === 'none'
        ? distance(points[i - 1], points[i]) / grid.size
        : gridDistance(g, at(points[i - 1]), at(points[i]), cell)
  return `${+(total * grid.distance).toFixed(2)} ${grid.unit}`
}
let cachedGrid: { key: string; path: Path2D } | undefined
function gridPath(w: number, h: number, grid: Grid) {
  const c = new Path2D()
  if (grid.type === 'square') {
    for (let x = grid.x % grid.size; x < w; x += grid.size) {
      c.moveTo(x, 0)
      c.lineTo(x, h)
    }
    for (let y = grid.y % grid.size; y < h; y += grid.size) {
      c.moveTo(0, y)
      c.lineTo(w, y)
    }
  } else {
    const { g, cell } = geometry(grid)
    const first = getNearestCellCoordinates(g, -grid.x, -grid.y, cell),
      last = getNearestCellCoordinates(g, w - grid.x, h - grid.y, cell)
    for (let j = first.y - 1; j <= last.y + 1; j++)
      for (let i = first.x - 1; i <= last.x + 1; i++) {
        const p = getCellLocation(g, i, j, cell)
        const corners = getCellCorners(g, p.x + grid.x, p.y + grid.y, cell)
        c.moveTo(corners[0].x, corners[0].y)
        for (const q of corners.slice(1, 4)) c.lineTo(q.x, q.y)
      }
  }
  return c
}
function gridLines(c: Ctx, w: number, h: number, grid: Grid, z: number) {
  if (grid.type === 'none' || grid.opacity === 0 || grid.size * z < 5) return
  const key = [w, h, grid.type, grid.size, grid.x, grid.y].join(':')
  if (cachedGrid?.key !== key) cachedGrid = { key, path: gridPath(w, h, grid) }
  c.save()
  c.strokeStyle = grid.color
  c.globalAlpha = grid.opacity
  c.lineWidth = 1 / z
  c.stroke(cachedGrid.path)
  c.restore()
}
function path(c: Ctx, points: Point[], close = false) {
  if (!points.length) return
  c.moveTo(points[0].x, points[0].y)
  for (const p of points.slice(1)) c.lineTo(p.x, p.y)
  if (close) c.closePath()
}
function tag(c: Ctx, p: Point, text: string, z: number, color = '#fff') {
  c.save()
  c.translate(p.x, p.y)
  c.scale(1 / z, 1 / z)
  c.font = '500 12px system-ui'
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  const w = c.measureText(text).width + 14
  c.fillStyle = '#111716e8'
  c.beginPath()
  c.roundRect(-w / 2, -11, w, 22, 5)
  c.fill()
  c.fillStyle = color
  c.fillText(text, 0, 0)
  c.restore()
}
// Template captions sit on the map without a plate; an outline keeps them legible over any terrain.
function caption(c: Ctx, p: Point, text: string, z: number, color: string) {
  c.save()
  c.translate(p.x, p.y)
  c.scale(1 / z, 1 / z)
  c.font = '700 15px system-ui'
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  c.lineJoin = 'round'
  c.shadowColor = color
  c.shadowBlur = 8
  c.strokeStyle = '#091010e6'
  c.lineWidth = 4
  c.strokeText(text, 0, 0)
  c.shadowBlur = 0
  c.fillStyle = '#fff'
  c.fillText(text, 0, 0)
  c.restore()
}
const hitCanvas = document.createElement('canvas').getContext('2d')!
export function hitDrawing(m: Mark, p: Point, z: number) {
  return drawMark(hitCanvas, m, z, p)
}
export function noteInk(color: string) {
  const rgb = parseInt(color.slice(1), 16)
  return (rgb >> 16) * 0.299 + ((rgb >> 8) & 255) * 0.587 + (rgb & 255) * 0.114 > 145 ? '#242823' : '#ffffff'
}
function drawMark(c: Ctx, m: Mark, z: number, hit?: Point) {
  const [a, b = a] = m.points,
    kind = m.kind
  const r = distance(a, b)
  c.save()
  if (m.rotation) {
    const pivot = pivotOf(m)
    c.translate(pivot.x, pivot.y)
    c.rotate(m.rotation * Math.PI / 180)
    c.translate(-pivot.x, -pivot.y)
  }
  c.globalAlpha = m.opacity ?? 1
  if (m.blend) c.globalCompositeOperation = 'multiply'
  c.lineJoin = c.lineCap = 'round'
  c.strokeStyle = m.color
  c.fillStyle = m.color + '48'
  c.lineWidth = m.width
  if (m.dash !== 'solid') c.setLineDash(m.dash === 'dashed' ? [14, 10] : [1, 8])
  c.beginPath()
  if (walls.includes(kind)) {
    c.strokeStyle = m.open
      ? '#68e5b6'
      : kind === 'door'
        ? '#ffb659'
        : kind === 'window'
          ? '#8fdfff'
          : '#ff7373'
    c.lineWidth = 5 / z
    if (m.open) c.setLineDash([5 / z, 7 / z])
    path(c, m.points)
  } else if (isText(m)) {
    const t = textLayout(m)
    c.rect(t.x, t.y, t.width, t.height)
    if (!hit) {
      if (kind === 'note') {
        c.fillStyle = m.color
        c.fill()
      }
      c.font = t.font
      c.textBaseline = 'middle'
      c.fillStyle = kind === 'note' ? noteInk(m.color) : m.color
      t.lines.forEach((line, i) => c.fillText(line, a.x, t.y + t.pad + (i + 0.5) * t.line))
    }
  } else if (kind === 'rect' || kind === 'fog' || kind === 'reveal') c.rect(a.x, a.y, b.x - a.x, b.y - a.y)
  else if (kind === 'circle' || kind === 'ring') {
    c.arc(a.x, a.y, r, 0, Math.PI * 2)
    if (kind === 'ring') {
      c.moveTo(a.x + r * 0.65, a.y)
      c.arc(a.x, a.y, r * 0.65, 0, Math.PI * 2, true)
    }
  } else if (kind === 'triangle')
    path(
      c,
      [
        { x: (a.x + b.x) / 2, y: a.y },
        { x: b.x, y: b.y },
        { x: a.x, y: b.y },
      ],
      true,
    )
  else if (kind === 'cone') {
    path(c, conePoints(m), true)
  } else {
    if (kind === 'beam') {
      c.lineWidth = beamWidth(m)
      c.globalAlpha *= 0.6
    }
    if (kind === 'paint') c.globalAlpha *= 0.45
    path(c, m.points, kind === 'polygon' || kind.endsWith('Poly'))
    if (kind === 'arrow') {
      const t = Math.atan2(b.y - a.y, b.x - a.x)
      for (const d of [-0.5, 0.5]) {
        c.moveTo(b.x, b.y)
        c.lineTo(b.x - 22 * Math.cos(t + d), b.y - 22 * Math.sin(t + d))
      }
    }
  }
  if (fogs.includes(kind)) {
    const hide = kind.startsWith('fog')
    c.globalAlpha = m.open ? 0.12 : 0.5
    c.fillStyle = hide ? '#0a1019' : '#85e6d1'
    c.strokeStyle = hide ? '#7986ac' : '#85e6d1'
  }
  if (hit) {
    c.setLineDash([])
    c.lineWidth += 12 / z
    const inside = (m.fill || ['rect', 'triangle', 'polygon', 'circle', 'text', 'note', 'cone', 'ring'].includes(kind)) &&
      c.isPointInPath(hit.x, hit.y, 'evenodd')
    const result = inside || c.isPointInStroke(hit.x, hit.y)
    c.restore()
    return result
  }
  if (kind !== 'text' && kind !== 'note') {
    if (m.fill || (fogs.includes(kind) && !kind.endsWith('Brush'))) c.fill('evenodd')
    c.stroke()
  }
  c.restore()
}
export function effectiveMarks(marks: Mark[], over: Overlay) {
  if (!over.pending.length && !over.style && !over.draft && !over.layerDraft) return marks
  const items = new Map(marks.map(m => [m.id, m]))
  for (const m of over.layerDraft || []) items.set(m.id, m)
  for (const m of [...over.pending, over.style, over.draft]) if (m) items.set(m.id, m)
  return [...items.values()]
}
function drawFrame(c: Ctx, m: Mark, z: number, selected: boolean, grid: Grid, cam: Camera, width: number, height: number) {
  const { center, angle, w, h, handles } = markFrame(m, z)
  if (selected) {
    c.save()
    c.translate(center.x, center.y)
    c.rotate(angle * Math.PI / 180)
    c.beginPath()
    c.rect(-w, -h, w * 2, h * 2)
    c.moveTo(0, -h)
    c.lineTo(0, -h - 25 / z)
    c.lineWidth = 3 / z
    c.strokeStyle = '#0d211dc0'
    c.stroke()
    c.lineWidth = 1.3 / z
    c.strokeStyle = '#92ffe1'
    c.stroke()
    c.restore()
    c.save()
    c.fillStyle = '#aeffe7'
    c.strokeStyle = '#12332b'
    c.lineWidth = 1.5 / z
    handles.forEach((p, i) => {
      c.beginPath()
      c.arc(p.x, p.y, (i === 4 ? 6 : 4.5) / z, 0, Math.PI * 2)
      c.fill()
      c.stroke()
    })
    c.restore()
  }
  const label = dimensions(m, grid)
  if (label) {
    const bottom = Math.max(...handles.map(p => p.y))
    const top = Math.min(...handles.map(p => p.y))
    const y = bottom * z + cam.y + 36 < height ? bottom + 23 / z : top - 23 / z
    const margin = Math.min(width / 2, label.length * 4 + 16)
    tag(c, {
      x: (clamp(center.x * z + cam.x, margin, width - margin) - cam.x) / z,
      y: (clamp(y * z + cam.y, 16, height - 16) - cam.y) / z,
    }, label, z, '#a3ffe1')
  }
}
export function pieceLayout(t: Piece, grid: Grid, z: number, active = false) {
  const radius = t.size * grid.size * 0.46 * z
  const corner = Math.max(14, radius + 5)
  const barWidth = radius * 2
  const orbit = Math.max(radius, (t.effects?.length || 0) * 3.3)
  const ringEdge = t.ring === 'double' ? 4 : t.ring && t.ring !== 'none' ? 2 : 0
  const edge = active ? (t.ring === 'double' ? 8 : 6) : ringEdge
  const barTop = Math.max(radius + edge + 3, (t.effects?.length ?? 0) >= 2 ? orbit + 13 : 0)
  const compact = barWidth < 54
  const barHeight = compact ? barWidth * 0.12 : 18
  const row = barHeight + (compact ? barWidth * 0.05 : 3)
  const nameY = barTop + row * t.bars.length + 12
  return { radius, corner, barWidth, barTop, barHeight, compact, row, nameY,
    labelY: t.name ? nameY + 24 : nameY, orbit, markY: -Math.max(orbit + 12, corner) - 13 }
}
const glyphs = new Map<string, Path2D>()
function iconPath(key: string) {
  if (!glyphs.has(key)) {
    const glyph = new Path2D()
    for (const [tag, attrs] of icons[key as keyof typeof icons] || []) {
      if (!attrs || typeof attrs === 'string') continue
      if (tag === 'path' && 'd' in attrs) glyph.addPath(new Path2D(attrs.d))
      if (tag === 'circle' && 'cx' in attrs && 'cy' in attrs && 'r' in attrs) {
        glyph.moveTo(+attrs.cx + +attrs.r, +attrs.cy)
        glyph.arc(+attrs.cx, +attrs.cy, +attrs.r, 0, Math.PI * 2)
      }
    }
    glyphs.set(key, glyph)
  }
  return glyphs.get(key)!
}
function badge(c: Ctx, key: Effect, x: number, y: number) {
  c.save()
  c.translate(x, y)
  c.fillStyle = '#101817'
  c.strokeStyle = effects[key][1]
  c.lineWidth = 1
  c.beginPath()
  c.arc(0, 0, 9, 0, Math.PI * 2)
  c.fill()
  c.stroke()
  c.scale(0.55, 0.55)
  c.translate(-12, -12)
  c.lineWidth = 2.4
  c.lineJoin = c.lineCap = 'round'
  c.stroke(iconPath(key))
  c.restore()
}
export function doorBadgeRadius(z: number) {
  return clamp(13 * Math.min(1, z * 1.4), 8.5, 13)
}
export function interactiveDoors(s: State, layer: Layer): DoorView[] {
  if (layer !== 'play') return []
  const gm = s.gm && !s.preview
  if (gm) {
    return s.scene.marks
      .filter((m) => m.kind === 'door' && m.points.length >= 2)
      .map(({ id, version, points, open }) => ({ id, version, center: doorMidpoint(points), open }))
  }
  return s.scene.allowPlayerDoors ? s.scene.doors || [] : []
}
export function doorAt(s: State, layer: Layer, p: Point, z: number): DoorView | undefined {
  const hitR = doorBadgeRadius(z) + 3
  let best: DoorView | undefined
  let bestDist = hitR
  for (const door of interactiveDoors(s, layer)) {
    const d = distance(door.center, p) * z
    if (d <= bestDist) {
      bestDist = d
      best = door
    }
  }
  return best
}
function drawDoorControl(c: Ctx, door: DoorView, z: number, hovered: boolean) {
  const mid = door.center
  const r = doorBadgeRadius(z)
  const color = door.open ? (hovered ? '#a8ffe2' : '#68e5b6') : hovered ? '#ffd596' : '#ffb659'
  c.save()
  c.translate(mid.x, mid.y)
  c.scale(1 / z, 1 / z)
  if (hovered) {
    c.beginPath()
    c.arc(0, 0, r + 3, 0, Math.PI * 2)
    c.fillStyle = door.open ? '#68e5b633' : '#ffb65933'
    c.fill()
  }
  c.beginPath()
  c.arc(0, 0, r, 0, Math.PI * 2)
  c.fillStyle = door.open ? '#13241fe8' : '#1b1a16ee'
  c.strokeStyle = color
  c.lineWidth = hovered ? 2.2 : 1.6
  c.fill()
  c.stroke()
  const scale = (r * 1.15) / 24
  c.scale(scale, scale)
  c.translate(-12, -12)
  c.strokeStyle = color
  c.lineWidth = 2.1
  c.lineJoin = c.lineCap = 'round'
  c.stroke(iconPath(door.open ? 'door-open' : 'door-closed'))
  c.restore()
}
function controlPoint(c: Ctx, p: Point, z: number) {
  c.beginPath()
  c.arc(p.x, p.y, 4 / z, 0, Math.PI * 2)
  c.fillStyle = '#a1ffe4'
  c.strokeStyle = '#142824'
  c.lineWidth = 1.5 / z
  c.fill()
  c.stroke()
}
function drawLightControl(c: Ctx, m: Mark, z: number, selected: boolean, single: boolean) {
  const [a, b = a] = m.points
  const r = distance(a, b)
  c.save()
  if (r > 1) {
    c.strokeStyle = selected ? '#88f7dd' : m.open ? '#8ea09c' : m.color
    c.globalAlpha = selected ? 1 : m.open ? 0.35 : 0.65
    c.lineWidth = 1.4 / z
    c.setLineDash([6 / z, 5 / z])
    c.beginPath()
    if (m.beam && m.beam.angle < 360) {
      const start = ((m.beam.direction - 90 - m.beam.angle / 2) * Math.PI) / 180
      c.moveTo(a.x, a.y)
      c.arc(a.x, a.y, r, start, start + (m.beam.angle * Math.PI) / 180)
      c.closePath()
    } else {
      c.arc(a.x, a.y, r, 0, Math.PI * 2)
    }
    c.stroke()
  }
  c.setLineDash([])
  if (selected) {
    c.beginPath()
    c.arc(a.x, a.y, 15 / z, 0, Math.PI * 2)
    selectionStroke(c, z)
    if (single) controlPoint(c, b, z)
  }
  c.globalAlpha = m.open ? 0.55 : 1
  c.translate(a.x, a.y)
  c.scale(1 / z, 1 / z)
  c.beginPath()
  c.arc(0, 0, 11, 0, Math.PI * 2)
  c.fillStyle = '#141c1be8'
  c.strokeStyle = m.open ? '#8ea09c' : m.color
  c.lineWidth = 1.8
  c.fill()
  c.stroke()
  c.scale(0.58, 0.58)
  c.translate(-12, -12)
  c.strokeStyle = m.open ? '#8ea09c' : m.color
  c.lineWidth = 2.2
  c.lineJoin = c.lineCap = 'round'
  c.stroke(iconPath('sun'))
  if (m.open) {
    c.beginPath()
    c.moveTo(4, 20)
    c.lineTo(20, 4)
    c.strokeStyle = '#ff8578'
    c.lineWidth = 2.4
    c.stroke()
  }
  c.restore()
}
function selectionStroke(c: Ctx, z: number) {
  c.save()
  c.globalAlpha = 1
  c.strokeStyle = '#102421cb'
  c.lineWidth = 4 / z
  c.stroke()
  c.strokeStyle = '#88f7dd'
  c.shadowColor = '#88f7dd66'
  c.shadowBlur = 5
  c.lineWidth = 2 / z
  c.stroke()
  c.restore()
}
function drawPiece(
  c: Ctx,
  t: Piece,
  p: Point,
  src: string,
  grid: Grid,
  z: number,
  over: Overlay,
  active: boolean,
  invalidate: () => void,
) {
  const { radius, corner, barWidth, barTop, barHeight: h, compact, row, orbit, markY, nameY, labelY } = pieceLayout(t, grid, z, active)
  const r = radius / z,
    selected = over.selected.includes(t.id)
  const img = image(src, invalidate)
  c.save()
  c.translate(p.x, p.y)
  if (t.hidden) c.globalAlpha = 0.47
  if (t.lit && (t.light || t.dim)) {
    const l = Math.max(t.dim, t.light) * grid.size,
      g = c.createRadialGradient(0, 0, r, 0, 0, l + r)
    g.addColorStop(0, t.lightColor + '60')
    g.addColorStop(1, t.lightColor + '00')
    c.fillStyle = g
    c.fillRect(-l - r, -l - r, 2 * (l + r), 2 * (l + r))
  }
  c.save()
  if (t.aspect) c.scale(Math.min(1,t.aspect), Math.min(1,1/t.aspect))
  c.beginPath()
  c.arc(0, 0, r, 0, Math.PI * 2)
  c.fillStyle = '#25302f'
  c.shadowColor = '#080f12'
  c.shadowBlur = 12
  c.shadowOffsetY = 5
  c.fill()
  c.shadowColor = 'transparent'
  c.save()
  c.clip()
  c.rotate((t.rotation * Math.PI) / 180)
  if (img) c.drawImage(img, -r, -r, 2 * r, 2 * r)
  c.restore()
  if (t.ring && t.ring !== 'none') {
    c.save()
    c.strokeStyle = t.color
    c.lineWidth = (t.ring === 'double' ? 1.5 : 3) / z
    if (t.ring === 'dashed' || t.ring === 'dotted') {
      const step = 2 * Math.PI * r / Math.max(6, Math.round(r * z * 2 * Math.PI / (t.ring === 'dashed' ? 14 : 7)))
      c.lineCap = 'round'
      const dash = t.ring === 'dashed' ? step / 2 : 0
      c.setLineDash([dash, step - dash])
    }
    c.stroke()
    if (t.ring === 'double') {
      c.beginPath()
      c.arc(0, 0, r + 3 / z, 0, 2 * Math.PI)
      c.stroke()
    }
    c.restore()
  }
  if (active) {
    c.strokeStyle = '#ffce61'
    c.lineWidth = 2 / z
    c.beginPath()
    c.arc(0, 0, r + (t.ring === 'double' ? 7 : 5) / z, 0, Math.PI * 2)
    c.stroke()
    c.setLineDash([])
  }
  c.restore()
  if (selected || over.hover === t.id) {
    const aspect = t.aspect || 1
    const gap = ((active ? 9 : 3) + (t.ring === 'double' ? 3 : t.ring && t.ring !== 'none' ? 1 : 0)) / z
    c.beginPath()
    c.ellipse(0, 0, r * Math.min(1, aspect) + gap, r / Math.max(1, aspect) + gap, 0, 0, Math.PI * 2)
    if (selected) selectionStroke(c, z)
    else {
      c.strokeStyle = '#cbfff1aa'
      c.lineWidth = 1 / z
      c.stroke()
    }
  }
  c.scale(1 / z, 1 / z)
  const statuses = t.effects || []
  statuses.forEach((key, i) => {
    const angle = -Math.PI / 2 + i * 2 * Math.PI / statuses.length
    badge(c, key, Math.cos(angle) * orbit, Math.sin(angle) * orbit)
  })
  const resizing = over.drag[t.id]?.size
  if (resizing !== undefined && over.hud !== t.id) tag(c, { x: 0, y: -corner - 16 }, `${+resizing.toFixed(2)} 格`, 1, '#a3ffe1')
  if (selected && over.handles && over.selected.length === 1) {
    c.lineWidth = 1
    c.strokeStyle = '#bfffee'
    c.strokeRect(-corner, -corner, 2 * corner, 2 * corner)
    c.fillStyle = '#a1ffe4'
    c.strokeStyle = '#172823'
    for (const { x, y } of corners) {
      c.fillRect(x * corner - 4, y * corner - 4, 8, 8)
      c.strokeRect(x * corner - 4, y * corner - 4, 8, 8)
    }
  }
  // The HUD shows editable copies of the bars and captions.
  if (over.hud === t.id) {
    c.restore()
    return
  }
  let y = barTop
  c.textBaseline = 'middle'
  c.lineJoin = 'round'
  const left = -barWidth / 2
  const inset = compact ? h * 0.16 : 1.5
  for (const bar of t.bars) {
    c.fillStyle = '#0d1312e8'
    c.beginPath()
    c.roundRect(left, y, barWidth, h, 4)
    c.fill()
    c.fillStyle = bar.color
    c.beginPath()
    c.roundRect(left + inset, y + inset, (barWidth - 2 * inset) * clamp(bar.value / bar.max, 0, 1), h - 2 * inset, 3)
    c.fill()
    if (compact) {
      y += row
      continue
    }
    const value = `${bar.value} / ${bar.max}`
    c.strokeStyle = '#0d1312e0'
    c.lineWidth = 3
    c.fillStyle = '#fff'
    c.font = 'bold 12.5px system-ui'
    const numbers = c.measureText(value).width
    c.font = '600 11px system-ui'
    const named = c.measureText(bar.name).width + numbers + 20 <= barWidth
    if (named) {
      c.textAlign = 'left'
      c.strokeText(bar.name, left + 6, y + h / 2)
      c.fillText(bar.name, left + 6, y + h / 2)
    }
    c.font = 'bold 12.5px system-ui'
    c.textAlign = named ? 'right' : 'center'
    const x = named ? -left - 6 : 0
    c.strokeText(value, x, y + h / 2, barWidth - 6)
    c.fillText(value, x, y + h / 2, barWidth - 6)
    y += row
  }
  c.textAlign = 'center'
  if (t.mark || t.locked || t.hidden)
    tag(
      c,
      { x: 0, y: markY },
      [t.hidden ? '隐' : '', t.locked ? '锁' : '', t.mark].filter(Boolean).join(' '),
      1,
    )
  if (t.name) tag(c, { x: 0, y: nameY }, t.name, 1)
  if (t.label && t.label !== t.name) tag(c, { x: 0, y: labelY }, t.label, 1)
  c.restore()
}
// The weather tint eases between targets; the scene redraws only while it is still moving.
let tint = { color: [0, 0, 0], alpha: 0 },
  tintFrom = tint,
  tintGoal = '',
  tintStart = 0
function weatherTint(weather: Weather | undefined, invalidate: () => void) {
  const on = weather?.on && weather.tint.alpha > 0
  const goal = on ? weather.tint : { color: weather?.tint.color || '#000000', alpha: 0 }
  const key = `${goal.color}:${goal.alpha}`
  const now = performance.now()
  const n = parseInt(goal.color.slice(1), 16)
  const to = [(n >> 16) & 255, (n >> 8) & 255, n & 255]
  if (key !== tintGoal) {
    // The first scene opens already tinted; later changes ease in.
    tintFrom = tintGoal ? tint : { color: to, alpha: goal.alpha }
    tintGoal = key
    tintStart = now
  }
  const span = (weather?.transition ?? 0) * 1000
  const k = span > 0 ? Math.min(1, (now - tintStart) / span) : 1
  const e = k * k * (3 - 2 * k)
  // A tint fading in from nothing keeps its target colour instead of passing through black.
  const from = tintFrom.alpha > 0 ? tintFrom.color : to
  tint = { color: to.map((v, i) => from[i] + (v - from[i]) * e), alpha: tintFrom.alpha + (goal.alpha - tintFrom.alpha) * e }
  if (k < 1) invalidate()
  return tint
}
function drawGlow(c: Ctx, a: Point, r: number, color: string, beam?:Mark['beam']) {
  c.save()
  if (beam && beam.angle<360) {
    const start=(beam.direction-90-beam.angle/2)*Math.PI/180
    c.beginPath()
    c.moveTo(a.x,a.y)
    c.arc(a.x,a.y,r,start,start+beam.angle*Math.PI/180)
    c.clip()
  }
  const glow = c.createRadialGradient(a.x, a.y, 0, a.x, a.y, r)
  glow.addColorStop(0, color + '9a')
  if (beam && beam.bright<1) glow.addColorStop(beam.bright,color+'54')
  glow.addColorStop(1, color + '00')
  c.fillStyle = glow
  c.fillRect(a.x - r, a.y - r, r * 2, r * 2)
  c.restore()
}

let cachedFog: ReturnType<typeof buildFog> | undefined
function buildFog(mask: string, edges: string, cols: number, gm: boolean) {
  const layer = document.createElement('canvas')
  const w = layer.width = cols * 3
  const h = layer.height = mask.length / cols * 3
  const ctx = layer.getContext('2d')!
  const pixels = ctx.createImageData(w, h)
  const memory = new Path2D()
  const colors = [[12, 17, 22, 255], [7, 11, 17, 176], null, [16, 19, 43, 85]]
  // Each sparse record is a three-digit cell index and nine two-bit samples.
  const detail = new Map<number, number>()
  for (let i = 0; i < edges.length; i += 7)
    detail.set(parseInt(edges.slice(i, i + 3), 36), parseInt(edges.slice(i + 3, i + 7), 36))
  for (let y = 0; y < h; y++) {
    let start = -1
    for (let x = 0; x < w; x++) {
      const i = Math.floor(y / 3) * cols + Math.floor(x / 3)
      const packed = detail.get(i)
      const v = packed === undefined ? Number(mask[i]) : (packed >> (2 * (y % 3 * 3 + x % 3))) & 3
      if (v === 1 && !gm) {
        if (start < 0) start = x
        continue
      }
      if (start >= 0) memory.rect(start, y, x - start, 1)
      start = -1
      const color = colors[v]
      if (color) pixels.data.set(color, (y * w + x) * 4)
    }
    if (start >= 0) memory.rect(start, y, w - start, 1)
  }
  ctx.putImageData(pixels, 0, 0)
  return { mask, edges, cols, gm, layer, memory }
}

export function render(
  canvas: HTMLCanvasElement,
  s: State,
  cam: Camera,
  over: Overlay,
  invalidate: () => void,
) {
  const dpr = Math.min(2, devicePixelRatio || 1),
    w = canvas.clientWidth,
    h = canvas.clientHeight
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr)
    canvas.height = Math.round(h * dpr)
  }
  const c = canvas.getContext('2d')!
  const { width, height } = s.board,
    { z } = cam
  const scene = s.scene,
    grid = over.grid || scene.grid
  c.setTransform(dpr, 0, 0, dpr, 0, 0)
  c.clearRect(0, 0, w, h)
  c.save()
  c.translate(cam.x, cam.y)
  c.scale(z, z)
  c.fillStyle = '#27312e'
  c.fillRect(0, 0, width, height)
  const bg = image(url(s.board), invalidate)
  if (bg) c.drawImage(bg, 0, 0, width, height)
  c.beginPath()
  c.rect(0, 0, width, height)
  c.clip()
  gridLines(c, width, height, grid, z)
  const gm = s.gm && !s.preview
  const layer: Layer = gm ? over.layer || 'play' : 'play'
  const { step, cols } = maskSize(s.board)
  const mask = over.live.mask || s.mask
  const edges = (over.live.mask ? over.live.edges : s.edges) || ''
  if (mask && (!cachedFog || cachedFog.mask !== mask || cachedFog.edges !== edges ||
      cachedFog.cols !== cols || cachedFog.gm !== gm)) cachedFog = buildFog(mask, edges, cols, gm)
  function shade() {
    if (!s.mask || !cachedFog) return
    const { layer } = cachedFog
    c.save()
    c.globalAlpha = gm ? 0.36 : 1
    c.imageSmoothingEnabled = true
    c.drawImage(layer, 0, 0, layer.width * step / 3, layer.height * step / 3)
    c.restore()
  }
  const marks = effectiveMarks(scene.marks, over)
  // Always render active light glows as composite scene lighting, decoupled from light handles.
  if (gm) {
    c.save()
    for (const m of marks) {
      if (m.kind !== 'light' || m.open) continue
      const [a, b = a] = m.points
      const r = distance(a, b)
      if (!r) continue
      c.globalAlpha = m.opacity ?? 1
      drawGlow(c, a, r, m.color, m.beam)
    }
    c.restore()
    shade()
  } else if (scene.glows?.length) {
    c.save()
    for (const light of scene.glows) {
      c.globalAlpha = light.opacity
      drawGlow(c, light, light.radius, light.color, light.beam)
    }
    c.restore()
  }
  for (const m of marks) {
    if (m.id === over.editing?.id || privileged(m)) continue
    drawMark(c, m, z)
  }
  for (const m of marks)
    if (m.template && m.text) caption(c, markFrame(m, z).center, m.text, z, m.color)
  const moving = new Map<string, Point & { size?: number }>(over.live.moving.map((m: any) => [m.id, m.point]))
  const assets = new Map(s.catalog.assets.map((a) => [a.id, a]))
  for (const t of [...scene.pieces].sort((a, b) => a.layer - b.layer)) {
    const pose = over.drag[t.id] || over.committing[t.id] || moving.get(t.id) || t
    drawPiece(
      c,
      pose.size && pose.size !== t.size ? { ...t, size: pose.size } : t,
      pose,
      url(assets.get(t.asset)),
      grid,
      z,
      over,
      t.id === scene.battle.current,
      invalidate,
    )
  }
  // Under the fog of war, so unexplored cells stay uniformly dark.
  const shadeWeather = weatherTint(over.weather || scene.weather, invalidate)
  if (shadeWeather.alpha > 0.002) {
    const [r, g, b] = shadeWeather.color.map(Math.round)
    c.save()
    c.globalCompositeOperation = 0.299 * r + 0.587 * g + 0.114 * b < 115 ? 'multiply' : 'soft-light'
    c.globalAlpha = Math.min(1, shadeWeather.alpha * 1.6)
    c.fillStyle = `rgb(${r},${g},${b})`
    c.fillRect(0, 0, width, height)
    c.restore()
  }
  if (!gm && s.mask && cachedFog) {
    // Keep the remembered map, not glow, bars or drawings from adjacent cells.
    c.save()
    c.scale(step / 3, step / 3)
    c.clip(cachedFog.memory)
    c.scale(3 / step, 3 / step)
    c.fillStyle = '#27312e'
    c.fillRect(0, 0, width, height)
    if (bg) c.drawImage(bg, 0, 0, width, height)
    c.fillStyle = '#070b11b0'
    c.fillRect(0, 0, width, height)
    c.restore()
    shade()
  }
  // Authoring layers: only render editing overlays belonging to the active layer.
  if (gm && layer === 'fog') {
    for (const m of marks) if (fogs.includes(m.kind)) drawMark(c, m, z)
  } else if (gm && layer === 'wall') {
    const ids = new Set(over.layerIds)
    for (const m of over.layerDraft || []) ids.add(m.id)
    const selected = marks.filter(m => ids.has(m.id))
    c.save()
    c.strokeStyle = '#88f7ddbd'
    c.lineWidth = 10 / z
    c.lineCap = 'round'
    c.beginPath()
    for (const m of selected) path(c, m.points)
    c.stroke()
    for (const m of marks) if (walls.includes(m.kind)) drawMark(c, m, z)
    for (const m of selected) for (const p of m.points) controlPoint(c, p, z)
    c.restore()
    if (over.draft?.kind === 'wall') {
      c.save()
      c.strokeStyle = '#182623'
      c.lineWidth = 1.5 / z
      over.draft.points.slice(0, -1).forEach((p, i) => {
        c.beginPath()
        c.arc(p.x, p.y, (i ? 3.5 : 6) / z, 0, Math.PI * 2)
        c.fillStyle = i ? '#fff' : '#79dfbf'
        c.fill()
        c.stroke()
      })
      c.restore()
    }
  } else if (gm && layer === 'light') {
    const ids = new Set(over.layerIds)
    for (const m of marks) if (m.kind === 'light') drawLightControl(c, m, z, ids.has(m.id), ids.size === 1)
  }
  // Interactive door controls on the play layer (all doors for GM, visible doors for players if allowed).
  for (const door of interactiveDoors(s, layer))
    drawDoorControl(c, door, z, over.hoverDoor === door.id)
  if (over.destination) {
    c.save()
    c.beginPath()
    c.setLineDash([4 / z, 3 / z])
    c.strokeStyle = over.blocked ? '#ff7373' : '#88f7dd'
    c.lineWidth = 2 / z
    c.arc(over.destination.x, over.destination.y, grid.size * 0.42, 0, Math.PI * 2)
    c.stroke()
    c.restore()
  }
  if (over.measure.length) {
    c.strokeStyle = '#ffdd7a'
    c.lineWidth = 2 / z
    c.beginPath()
    path(c, over.measure)
    c.stroke()
    for (const p of over.measure) {
      c.beginPath()
      c.arc(p.x, p.y, 4 / z, 0, Math.PI * 2)
      c.fillStyle = '#ffe397'
      c.fill()
    }
    const p = over.measure[over.measure.length - 1]
    tag(c, { x: p.x, y: p.y - 22 / z }, measure(over.measure, grid), z, '#ffdc7b')
  }
  if (over.box) {
    const [a, b] = over.box
    c.save()
    if (layer === 'wall' && a.x > b.x) c.setLineDash([6 / z, 4 / z])
    c.strokeStyle = '#88f7dd'
    c.lineWidth = 1 / z
    c.fillStyle = '#69fbdf29'
    c.fillRect(a.x, a.y, b.x - a.x, b.y - a.y)
    c.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y)
    c.restore()
  }
  for (const sig of [...over.live.signals, ...(over.local ? [over.local] : [])] as any[]) {
    if (sig.kind === 'focus' || sig.kind === 'thunder' || (sig.kind === 'cursor' && !over.cursors)) continue
    c.strokeStyle = `hsl(${(Array.from(String(sig.user)).reduce((n, ch) => n + ch.charCodeAt(0), 0) * 23) % 360},85%,68%)`
    c.lineWidth = 3 / z
    c.beginPath()
    if (sig.points) path(c, sig.points)
    else if (sig.kind === 'cursor')
      path(c, [sig, { x: sig.x + 5 / z, y: sig.y + 15 / z }, { x: sig.x + 14 / z, y: sig.y + 9 / z }], true)
    else c.arc(sig.x, sig.y, (sig.kind === 'laser' ? 6 : 22) / z, 0, Math.PI * 2)
    c.stroke()
  }
  c.restore()
  const active = over.editing || over.draft || marks.find(m => m.id === over.selectedMark)
  if (active && (active.id === over.selectedMark || active.template)) {
    c.save()
    c.translate(cam.x, cam.y)
    c.scale(z, z)
    drawFrame(c, active, z, active.id === over.selectedMark, grid, cam, w, h)
    c.restore()
  }
}
