import {
  getCellLocation,
  getCellCorners,
  getNearestCellCoordinates,
  gridDistance,
} from './legacy/helpers/grid'
import { geometry } from './gridGeometry'
import { conePoints, corners, dimensions, markFrame, textLayout } from './markGeometry'
import { beamWidth, isVolume, solidNames, spatialDistance, volumeOffset, volumePaths, volumeTest, type Waypoint3D } from './spatial'
import { doorMidpoint } from './collision'
import { image, url } from './assets'
import { projection, raisedPoint, visibleAt, type Camera, type Pose, type Projection } from './projection'
import { drawBase, drawFacing, drawPlinth, drawTether, drawWalls } from './diorama'
import { absoluteRoute, groundHeight, terrainGrid, type Terrain } from './terrain'
import { terrainMesh, wallGround } from './terrainMesh'
import { clipForeground, drawTerrain, drawTerrainGuide, type Foreground, type TerrainTool } from './terrainRender'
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
export function terrainColors(board: State['board'], t: Terrain, invalidate: () => void) {
  const bg = image(url(board), invalidate)
  if (!bg) throw new Error('地图尚未载入')
  const sample = document.createElement('canvas')
  sample.width = t.cols
  sample.height = t.rows
  const c = sample.getContext('2d')!
  c.imageSmoothingQuality = 'high'
  c.drawImage(bg, -t.x / t.size, -t.y / t.size, board.width / t.size, board.height / t.size)
  try { return c.getImageData(0, 0, t.cols, t.rows).data }
  catch { throw new Error('当前地图不允许读取像素，请使用笔刷或矩形') }
}
export const layerOf = (tool: string): Layer =>
  tool === 'wall' || tool === 'light' || tool === 'fog' ? tool : 'play'
export type { Camera } from './projection'
type Ctx = CanvasRenderingContext2D
export type Overlay = {
  terrain?: Terrain
  terrainEdit?: boolean
  terrainHover?: number
  layer?: Layer
  selected: string[]
  layerIds: string[]
  layerDraft?: Mark[]
  selectedMark?: string
  handles?: boolean
  posture?: Record<string, Partial<Pick<Piece, 'rotation' | 'tilt' | 'elevation'>>>
  drag: Record<string, Point & { size?: number }>
  committing: Record<string, Point & { size?: number; version: number }>
  draft?: Mark
  pending: Mark[]
  editing?: Mark
  style?: Mark
  measure: Waypoint3D[]
  spatial: boolean
  box?: Point[]
  screenBox?: boolean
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
function tag(c: Ctx, p: Point, text: string, z: number, color = '#fff', maxWidth = Infinity) {
  c.save()
  c.translate(p.x, p.y)
  c.scale(1 / z, 1 / z)
  c.font = '500 12px system-ui'
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  const w = Math.min(maxWidth, c.measureText(text).width + 14)
  c.fillStyle = '#111716e8'
  c.beginPath()
  c.roundRect(-w / 2, -11, w, 22, 5)
  c.fill()
  c.fillStyle = color
  c.fillText(text, 0, 0, Math.max(1, w - 14))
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
export function hitDrawing(m: Mark, p: Point, z: number, view: Projection, grid: Grid) {
  if (!view.rise) return drawMark(hitCanvas, m, z, p)
  const client = view.project(p)
  if (isVolume(m, view)) return drawVolume(hitCanvas, m, z, view, grid, client)
  hitCanvas.save()
  hitCanvas.transform(...view.matrix)
  const hit = drawMark(hitCanvas, m, z, client, 1)
  hitCanvas.restore()
  return hit
}
function drawVolume(c: Ctx, m: Mark, z: number, view: Projection, grid: Grid, hit?: Point) {
  const { outer, wire, guides, dx, dy } = volumePaths(m, view, z, grid)
  c.save()
  const width = m.kind === 'beam' ? 1.8 : clamp(m.width * z, 1.25, 8)
  if (hit) {
    c.lineWidth = width + 12
    const x = hit.x - dx, y = hit.y - dy
    const inside = c.isPointInPath(outer, x, y, 'evenodd') || c.isPointInStroke(outer, x, y) ||
      (!!m.elevation && c.isPointInStroke(guides, x, y))
    c.restore()
    return inside
  }
  c.translate(dx, dy)
  c.lineJoin = c.lineCap = 'round'
  c.strokeStyle = c.fillStyle = m.color
  if (m.blend) c.globalCompositeOperation = 'multiply'
  const opacity = m.opacity ?? 1
  if (m.fill) {
    c.globalAlpha = opacity * .23
    c.fill(outer, 'evenodd')
  }
  c.globalAlpha = opacity * .62
  c.lineWidth = Math.max(1, width * .5)
  c.setLineDash([4, 5])
  c.stroke(guides)
  c.setLineDash(m.dash === 'dotted' ? [1, 7] : m.dash === 'dashed' ? [12, 8] : [])
  c.globalAlpha = opacity * .83
  c.stroke(wire)
  c.globalAlpha = opacity
  c.lineWidth = width
  c.stroke(outer)
  c.restore()
}
export function noteInk(color: string) {
  const rgb = parseInt(color.slice(1), 16)
  return (rgb >> 16) * 0.299 + ((rgb >> 8) & 255) * 0.587 + (rgb & 255) * 0.114 > 145 ? '#242823' : '#ffffff'
}
function drawMark(c: Ctx, m: Mark, z: number, hit?: Point, screenScale?: number) {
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
  // The current path is already projected. Stroke ink in screen space so the pen
  // stays round across yaw/pitch changes. A beam's width is part of its footprint.
  const ink = screenScale && kind !== 'beam' && !isText(m)
  if (ink) {
    c.setTransform(screenScale, 0, 0, screenScale, 0, 0)
    c.lineWidth = Math.max(1, m.width * z)
    if (m.dash !== 'solid') c.setLineDash(m.dash === 'dashed' ? [14 * z, 10 * z] : [1 * z, 8 * z])
  }
  if (hit) {
    c.setLineDash([])
    c.lineWidth += ink ? 12 : 12 / z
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
function drawFrame(c: Ctx, m: Mark, z: number, selected: boolean, grid: Grid, view: Projection,
  width: number, height: number, pieces: Pose[], terrain?: Terrain) {
  const { center, handles } = markFrame(m, z)
  const dy = volumeOffset(m, view, grid.size * z)
  const points = handles.map(p => view.project(p, groundHeight(terrain, p)))
  c.save()
  c.translate(0, dy)
  if (selected) {
    c.beginPath()
    path(c, [points[0], points[1], points[3], points[2]], true)
    c.moveTo((points[0].x + points[2].x) / 2, (points[0].y + points[2].y) / 2)
    c.lineTo(points[4].x, points[4].y)
    c.lineWidth = 3
    c.strokeStyle = '#0d211dc0'
    c.stroke()
    c.lineWidth = 1.3
    c.strokeStyle = '#92ffe1'
    c.stroke()
    c.fillStyle = '#aeffe7'
    c.strokeStyle = '#12332b'
    c.lineWidth = 1.5
    points.forEach((p, i) => {
      c.beginPath()
      c.arc(p.x, p.y, i === 4 ? 6 : 4.5, 0, Math.PI * 2)
      c.fill()
      c.stroke()
    })
  }
  c.restore()
  let label = dimensions(m, grid)
  if (isVolume(m, view)) {
    const within = volumeTest({ ...m, elevation: (m.elevation || 0) + groundHeight(terrain, m.points[0]) / grid.size }, grid)
    let count = 0
    c.save()
    c.beginPath()
    for (const { t, foot, radius, base } of pieces) if (within({ ...t, elevation: (t.elevation || 0) + base / grid.size })) {
      count++
      const r = radius + 7
      c.moveTo(foot.x + r, foot.y)
      c.ellipse(foot.x, foot.y, r, radius * view.squash + 6, 0, 0, 2 * Math.PI)
    }
    c.lineWidth = 4
    c.strokeStyle = '#092c26'
    c.stroke()
    c.setLineDash([6, 3])
    c.lineWidth = 2
    c.strokeStyle = '#a3ffe1'
    c.stroke()
    c.restore()
    label = `${solidNames[m.kind]} · ${count} 枚 · ${label}`
    if (['rect', 'beam', 'ring'].includes(m.kind)) label += ` · 高 ${+((m.thickness ?? 1) * grid.distance).toFixed(2)} ${grid.unit}`
  }
  if (label) {
    const ys = points.map(p => p.y + dy)
    if (isVolume(m, view) && m.kind === 'circle') {
      const r = distance(m.points[0], m.points[1]) * z
      const y = view.project(center, groundHeight(terrain, center)).y + dy
      ys.push(y - r, y + r)
    }
    const bottom = Math.max(...ys), top = Math.min(...ys)
    const y = bottom + 36 < height ? bottom + 23 : top - 23
    c.save()
    c.font = '500 12px system-ui'
    const margin = Math.min(width / 2, c.measureText(label).width / 2 + 12)
    tag(c, {
      x: clamp(view.project(center).x, margin, width - margin),
      y: clamp(y, 16, height - 16),
    }, label, 1, '#a3ffe1', width - 8)
    c.restore()
  }
}
export function pieceLayout(t: Piece, grid: Grid, z: number, active = false, pose?: Pose) {
  const radius = t.size * grid.size * 0.46 * z
  const shape = pose?.lean
  const extent = shape && pose ? Math.abs(shape.b) * radius + Math.abs(shape.d) * pose.height : 0
  const corner = Math.max(14, (pose?.height ?? radius) + 5)
  const barWidth = radius * 2
  const orbit = Math.max(radius, (t.effects?.length || 0) * 3.3)
  const ringEdge = t.ring === 'double' ? 4 : t.ring && t.ring !== 'none' ? 2 : 0
  const edge = active ? (t.ring === 'double' ? 8 : 6) : ringEdge
  const barTop = Math.max(radius + edge + 3, (t.effects?.length ?? 0) >= 2 ? orbit + 13 : 0,
    pose?.lift ? pose.lift + pose.footprintY + 10 : 0,
    shape && pose ? pose.center.y - pose.body.y + extent + 6 : 0)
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
export function interactiveDoors(s: State, layer: Layer, live?: Overlay['live']): DoorView[] {
  if (layer !== 'play') return []
  const gm = s.gm && !s.preview
  if (gm) {
    return s.scene.marks
      .filter((m) => m.kind === 'door' && m.points.length >= 2)
      .map(({ id, version, points, open }) => ({ id, version, center: doorMidpoint(points), open }))
  }
  const doors = s.scene.allowPlayerDoors ? s.scene.doors || [] : []
  const mask = live?.mask
  return mask ? doors.filter(d => visibleAt(s.board, mask, live?.edges, d.center)) : doors
}
function doorPoint(s: State, door: DoorView, view: Projection, cam: Camera) {
  return view.project(door.center, wallGround(s.scene.terrain, door.center) +
    (cam.walls && !door.open ? s.scene.grid.size * 0.42 : 0))
}
export function doorAt(s: State, layer: Layer, p: Point, cam: Camera, live?: Overlay['live']): DoorView | undefined {
  const view = projection(cam)
  const hitR = doorBadgeRadius(cam.z) + 3
  let best: DoorView | undefined
  let bestDist = hitR
  for (const door of interactiveDoors(s, layer, live)) {
    const d = distance(doorPoint(s, door, view, cam), p)
    if (d <= bestDist) {
      bestDist = d
      best = door
    }
  }
  return best
}
function drawDoorControl(c: Ctx, door: DoorView, mid: Point, z: number, hovered: boolean) {
  const r = doorBadgeRadius(z)
  const color = door.open ? (hovered ? '#a8ffe2' : '#68e5b6') : hovered ? '#ffd596' : '#ffb659'
  c.save()
  c.translate(mid.x, mid.y)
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
function pieceLight(c: Ctx, t: Piece, grid: Grid) {
  if (t.lit && (t.light || t.dim)) {
    c.save()
    c.translate(t.x, t.y)
    if (t.hidden) c.globalAlpha = 0.47
    const r = t.size * grid.size * 0.46
    const l = Math.max(t.dim, t.light) * grid.size,
      g = c.createRadialGradient(0, 0, r, 0, 0, l + r)
    g.addColorStop(0, t.lightColor + '60')
    g.addColorStop(1, t.lightColor + '00')
    c.fillStyle = g
    c.fillRect(-l - r, -l - r, 2 * (l + r), 2 * (l + r))
    c.restore()
  }
}
function drawBadge(c: Ctx, t: Piece, r: number, img: HTMLImageElement | undefined, active: boolean, upright: boolean) {
  c.save()
  if (t.aspect) c.scale(Math.min(1,t.aspect), Math.min(1,1/t.aspect))
  c.beginPath()
  c.arc(0, 0, r, 0, Math.PI * 2)
  c.fillStyle = '#25302f'
  c.shadowColor = '#080f12'
  c.shadowBlur = upright ? 0 : 12
  c.shadowOffsetY = upright ? 0 : 5
  c.fill()
  c.shadowColor = 'transparent'
  c.save()
  c.clip()
  if (!upright) c.rotate((t.rotation * Math.PI) / 180)
  if (img) c.drawImage(img, -r, -r, 2 * r, 2 * r)
  c.restore()
  if (t.ring && t.ring !== 'none') {
    c.save()
    c.strokeStyle = t.color
    c.lineWidth = t.ring === 'double' ? 1.5 : 3
    if (t.ring === 'dashed' || t.ring === 'dotted') {
      const step = 2 * Math.PI * r / Math.max(6, Math.round(r * 2 * Math.PI / (t.ring === 'dashed' ? 14 : 7)))
      c.lineCap = 'round'
      const dash = t.ring === 'dashed' ? step / 2 : 0
      c.setLineDash([dash, step - dash])
    }
    c.stroke()
    if (t.ring === 'double') {
      c.beginPath()
      c.arc(0, 0, r + 3, 0, 2 * Math.PI)
      c.stroke()
    }
    c.restore()
  }
  if (active && !upright) {
    c.strokeStyle = '#ffce61'
    c.lineWidth = 2
    c.beginPath()
    c.arc(0, 0, r + (t.ring === 'double' ? 7 : 5), 0, Math.PI * 2)
    c.stroke()
    c.setLineDash([])
  }
  c.restore()
}
function drawPiece(c: Ctx, pose: Pose, src: string, grid: Grid, z: number, over: Overlay,
  active: boolean, invalidate: () => void, view: Projection, faded = false) {
  const { t, body, height } = pose
  const { radius, corner, barWidth, barTop, barHeight: h, compact, row, orbit, markY, nameY, labelY } = pieceLayout(t, grid, z, active, pose)
  const selected = over.selected.includes(t.id)
  const standee = view.rise && t.standee
  const art = standee ? image(standee === 'token' ? src : standee, invalidate) : undefined
  c.save()
  if (t.hidden) c.globalAlpha = 0.47
  if (faded) c.globalAlpha *= 0.32
  if (view.rise) drawBase(c, pose, view, selected, active, over.hover === t.id)
  c.translate(body.x, body.y)
  c.save()
  if (pose.lean) {
    const { a, b, c: shear, d } = pose.lean
    c.translate(0, pose.lift)
    c.transform(a, b, shear, d, 0, 0)
    c.translate(0, -pose.lift)
  }
  if (art) {
    const factor = Math.min(radius * 2 / art.naturalWidth, height * 2 / art.naturalHeight)
    const w = factor * art.naturalWidth, h = factor * art.naturalHeight
    c.drawImage(art, -w / 2, height - h, w, h)
  } else drawBadge(c, t, radius, image(src, invalidate), active, !!view.rise)
  if (selected || over.hover === t.id) {
    const aspect = t.aspect || 1
    const gap = (active && !view.rise ? 9 : 3) + (t.ring === 'double' ? 3 : t.ring && t.ring !== 'none' ? 1 : 0)
    c.beginPath()
    if (art) c.roundRect(-radius - gap, -height - gap, (radius + gap) * 2, (height + gap) * 2, 6)
    else c.ellipse(0, 0, radius * Math.min(1, aspect) + gap, radius / Math.max(1, aspect) + gap, 0, 0, Math.PI * 2)
    if (selected) selectionStroke(c, 1)
    else {
      c.strokeStyle = '#cbfff1aa'
      c.lineWidth = 1
      c.stroke()
    }
  }
  c.restore()
  if (faded) { c.restore(); return }
  if (view.rise) {
    c.save()
    c.translate(0, pose.lift)
    drawFacing(c, pose, view, selected, active, over.posture?.[t.id]?.rotation !== undefined)
    c.restore()
  }
  c.save()
  c.translate(pose.center.x - body.x, pose.center.y - body.y)
  const statuses = t.effects || []
  statuses.forEach((key, i) => {
    const angle = -Math.PI / 2 + i * 2 * Math.PI / statuses.length
    badge(c, key, Math.cos(angle) * orbit, Math.sin(angle) * Math.max(orbit, height))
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
  c.restore()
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
  if (t.mark || t.locked || t.hidden || t.elevation)
    tag(
      c,
      { x: 0, y: markY },
      markText(t),
      1,
      t.elevation ? t.elevation > 0 ? '#96e4ff' : '#ffbc88' : '#fff',
    )
  if (t.name && !view.rise) tag(c, { x: 0, y: nameY }, t.name, 1)
  if (t.label && t.label !== t.name) tag(c, { x: 0, y: labelY }, t.label, 1)
  c.restore()
}
function markText(t: Piece) {
  const altitude = t.elevation ? `${t.elevation > 0 ? '+' : ''}${t.elevation} 格` : ''
  return [t.hidden ? '隐' : '', t.locked ? '锁' : '', t.mark, altitude].filter(Boolean).join(' ')
}
// Prefer the foot of the figure, then its free side or head. Crowded names return on hover.
function drawNames(c: Ctx, pieces: Pose[], shown: Pose[], over: Overlay, grid: Grid, z: number,
  current: string, w: number, h: number) {
  const occupied = pieces.map(p => ({
    x: p.body.x, y: p.body.y + (p.lift - p.height + p.radius * 0.6) / 2,
    rx: p.radius + 2, ry: (p.lift + p.height + p.radius * 0.6) / 2,
  }))
  const priority = (p: Pose) => p.t.id === over.hover ? 3 : over.selected.includes(p.t.id) ? 2 : p.t.id === current ? 1 : 0
  c.save()
  c.font = '500 12px system-ui'
  for (const p of shown) {
    const { t, body } = p
    if (over.hud === t.id) continue
    const { barWidth, barTop, row, labelY, markY } = pieceLayout(t, grid, z, t.id === current, p)
    const reserve = (text: string, offset: number) => occupied.push({
      x: body.x, y: body.y + offset, rx: c.measureText(text).width / 2 + 7, ry: 11,
    })
    if (t.label && t.label !== t.name) reserve(t.label, labelY)
    if (t.mark || t.locked || t.hidden || t.elevation) reserve(markText(t), markY)
    if (t.bars.length) {
      const ry = row * t.bars.length / 2
      occupied.push({ x: body.x, y: body.y + barTop + ry, rx: barWidth / 2, ry })
    }
  }
  for (const p of shown.sort((a, b) => priority(b) - priority(a))) {
    const { t, radius, body } = p
    if (!t.name || over.hud === t.id || (radius < 8 && !priority(p))) continue
    if (body.x + radius < 0 || body.x - radius > w || p.foot.y + radius < 0 || body.y - p.height > h) continue
    const { nameY, markY } = pieceLayout(t, grid, z, t.id === current, p)
    const max = Math.min(w - 28, priority(p) ? 240 : 120)
    let text = t.name
    if (c.measureText(text).width > max) {
      const chars = Array.from(text)
      let lo = 0, hi = chars.length
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1
        if (c.measureText(chars.slice(0, mid).join('') + '…').width <= max) lo = mid
        else hi = mid
      }
      text = chars.slice(0, lo).join('') + '…'
    }
    const rx = c.measureText(text).width / 2 + 7
    const x = clamp(body.x, rx + 3, w - rx - 3), y = body.y + nameY
    const above = body.y + markY - (t.mark || t.locked || t.hidden || t.elevation ? 24 : 0)
    const points = [{ x, y }, { x, y: above }, { x: x + rx + radius, y: body.y }, { x: x - rx - radius, y: body.y }]
    const spot = points.find(q => q.x >= rx && q.x <= w - rx && q.y >= 12 && q.y <= h - 12 &&
      !occupied.some(o => Math.abs(q.x - o.x) < o.rx + rx && Math.abs(q.y - o.y) < o.ry + 12))
      || (priority(p) ? { x, y: clamp(y, 12, h - 12) } : undefined)
    if (!spot) continue
    occupied.push({ ...spot, rx, ry: 11 })
    c.globalAlpha = t.hidden ? 0.57 : 1
    tag(c, spot, text, 1, priority(p) ? '#a3ffe1' : '#fff')
  }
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

let floorBuffer: HTMLCanvasElement | undefined
let tableBuffer: HTMLCanvasElement | undefined
let tableCache: { state: State; key: string; x: number; y: number; whole: boolean; tops: Foreground } | undefined

export function render(
  canvas: HTMLCanvasElement,
  s: State,
  cam: Camera,
  over: Overlay,
  pieces: Pose[],
  invalidate: () => void,
  terrainTool?: TerrainTool,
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
  const view = projection(cam)
  const terrain = over.terrain ?? scene.terrain
  const raised = view.rise && terrain?.data ? terrain : undefined
  const screen = (target = c) => target.setTransform(dpr, 0, 0, dpr, 0, 0)
  screen()
  c.clearRect(0, 0, w, h)
  if (view.rise) drawPlinth(c, s.board, view, grid.size * z)
  const bg = image(url(s.board), invalidate)
  const gm = s.gm && !s.preview
  const layer: Layer = gm ? over.layer || 'play' : 'play'
  const { step, cols } = maskSize(s.board)
  const mask = over.live.mask || s.mask
  const edges = (over.live.mask ? over.live.edges : s.edges) || ''
  if (mask && (!cachedFog || cachedFog.mask !== mask || cachedFog.edges !== edges ||
      cachedFog.cols !== cols || cachedFog.gm !== gm)) cachedFog = buildFog(mask, edges, cols, gm)
  function shade(c: Ctx) {
    if (!s.mask || !cachedFog) return
    const { layer } = cachedFog
    c.save()
    c.globalAlpha = gm ? 0.36 : 1
    c.imageSmoothingEnabled = true
    c.drawImage(layer, 0, 0, layer.width * step / 3, layer.height * step / 3)
    c.restore()
  }
  const marks = effectiveMarks(scene.marks, over)
  const assets = new Map(s.catalog.assets.map((a) => [a.id, a]))
  const focus: Pose[] = []
  const selected = new Set(over.selected)
  const priority = (p: Pose) => selected.has(p.t.id) ? 3 : p.t.id === over.hover ? 2 :
    p.t.id === scene.battle.current ? 1 : 0
  const shown: Pose[] = []
  const paint = (p: Pose) => {
    const { t, body, radius, height: half } = p
    if (body.x + radius < -300 || body.x - radius > w + 300 || body.y + half < -250 || body.y - half > h + 60) return
    const rank = view.rise && cam.cutaway ? priority(p) : 0
    const faded = rank < 3 && focus.some(f => priority(f) > rank && Math.abs(f.body.x - body.x) < (radius + f.radius) * 0.82 &&
      Math.abs(f.body.y - body.y) < (half + f.height) * 0.9)
    if (rank && !faded) focus.push(p)
    drawPiece(c, p, url(assets.get(t.asset)), grid, z, over, t.id === scene.battle.current, invalidate, view, faded)
    if (view.rise && !faded) shown.push(p)
  }
  const shadeWeather = weatherTint(over.weather || scene.weather, invalidate)
  function ground(elevation: number, c: Ctx, view: Projection) {
    c.save()
    const offset = elevation * view.lift * z
    c.translate(0, -offset)
    c.transform(...view.matrix)
    c.fillStyle = '#27312e'
    c.fillRect(0, 0, width, height)
    if (bg) c.drawImage(bg, 0, 0, width, height)
    c.beginPath()
    c.rect(0, 0, width, height)
    c.clip()
    gridLines(c, width, height, grid, z)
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
      shade(c)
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
      if (isVolume(m, view)) {
        c.save()
        screen(c)
        c.translate(0, -offset)
        drawVolume(c, m, z, view, grid)
        c.restore()
      } else drawMark(c, m, z, undefined, view.rise ? dpr : undefined)
    }
    c.save()
    screen(c)
    c.translate(0, -offset)
    for (const m of marks) if (m.template && m.text) {
      const p = view.project(markFrame(m, z).center)
      p.y += volumeOffset(m, view, grid.size * z)
      caption(c, p, m.text, 1, m.color)
    }
    c.restore()
    for (const p of pieces) {
      pieceLight(c, p.t, grid)
      if (!view.rise) {
        c.save()
        screen(c)
        paint(p)
        c.restore()
      }
    }
    // Under the fog of war, so unexplored cells stay uniformly dark.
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
      shade(c)
    }
    c.restore()
  }
  const mesh = raised && terrainMesh(raised, s.board)
  const complex = mesh && mesh.sides.length > 350
  const watched = raised && cam.cutaway && !over.terrainEdit ?
    pieces.filter(priority).sort((a, b) => priority(b) - priority(a)) : []
  function table(c: Ctx, view: Projection, w: number, h: number, refresh: () => void) {
    // Composite lighting, grid and fog once before clipping to complex top paths.
    // Leave room for terrain rising into view from below.
    const pad = raised ? Math.ceil(15.5 * raised.size * view.lift * z * dpr) : 0
    let floor: HTMLCanvasElement | undefined
    const { width, height } = c.canvas
    if (complex && width && height && width * (height + pad) <= 4_194_304) {
      floor = floorBuffer ??= document.createElement('canvas')
      if (floor.width !== width || floor.height < height + pad || width * floor.height > 4_194_304) {
        floor.width = width
        floor.height = height + pad
      }
      const ctx = floor.getContext('2d')!
      screen(ctx)
      ctx.clearRect(0, 0, floor.width / dpr, floor.height / dpr)
      ground(0, ctx, view)
    }
    function paintFloor(level: number) {
      if (!floor) return ground(level, c, view)
      c.drawImage(floor, 0, -level * view.lift * z, floor.width / dpr, floor.height / dpr)
    }
    paintFloor(0)
    const tops = raised && drawTerrain(c, raised, s.board, view, w, h, bg, refresh, paintFloor, watched, dpr,
      !gm && mask ? p => visibleAt(s.board, mask, edges, p) : undefined)
    if (view.rise && cam.walls) drawWalls(c, s, marks, cam, view, over, pieces, w, h, refresh, tops)
    return tops
  }
  // The snapshot is immutable. Reuse a small overscan only while all transient
  // layers are idle; in particular never reuse it during a live vision change.
  const margin = 112
  const bw = Math.ceil((w + margin * 2) * dpr), bh = Math.ceil((h + margin * 2) * dpr)
  const reusable = complex && bg && bw * bh <= 3_145_728 && !watched.length && !over.terrain &&
    !over.terrainEdit && !over.grid && !over.editing && marks === scene.marks && !over.live.mask &&
    !over.live.moving.length && !Object.keys(over.drag).length && !Object.keys(over.committing).length
  let tops: Foreground | undefined, dx = 0, dy = 0
  if (reusable) {
    const key = [bw, bh, dpr, z, cam.pitch, cam.yaw, cam.walls, gm, ...shadeWeather.color, shadeWeather.alpha].join(':')
    const buffer = tableBuffer ??= document.createElement('canvas')
    const cache = tableCache
    if (cache && cache.state === s && cache.key === key && (cache.whole ||
        (Math.abs(cam.x - cache.x + margin) <= margin && Math.abs(cam.y - cache.y + margin) <= margin))) {
      tops = cache.tops
      dx = cam.x - cache.x
      dy = cam.y - cache.y
    } else {
      tableCache = undefined
      if (buffer.width !== bw || buffer.height !== bh) { buffer.width = bw; buffer.height = bh }
      const ctx = buffer.getContext('2d')!
      screen(ctx)
      ctx.clearRect(0, 0, bw / dpr, bh / dpr)
      const bounds = view.bounds(s.board)
      const peak = (mesh.tops.reduce((max, top) => Math.max(max, top.h), 0) + grid.size) * view.lift * z
      const whole = bounds.w + 24 <= bw / dpr && bounds.h + peak + 24 <= bh / dpr
      const x = cam.x + (whole ? (bw / dpr - bounds.w) / 2 - bounds.x : margin)
      const y = cam.y + (whole ? (bh / dpr - bounds.h + peak) / 2 - bounds.y : margin)
      const padded = projection({ ...cam, x, y })
      let stable = true
      tops = table(ctx, padded, bw / dpr, bh / dpr, () => {
        stable = false
        tableCache = undefined
        invalidate()
      })
      if (stable && tops) tableCache = { state: s, key, x, y, whole, tops }
      dx = cam.x - x
      dy = cam.y - y
    }
    c.drawImage(buffer, dx, dy, bw / dpr, bh / dpr)
  } else {
    tableCache = undefined
    tops = table(c, view, w, h, invalidate)
  }
  if (gm && over.terrainEdit) drawTerrainGuide(c, terrain ?? terrainGrid(s.board, grid), s.board, view,
    w, h, terrainTool, over.terrainHover)
  if (view.rise) {
    for (const p of pieces) {
      c.save()
      if (tops && !(cam.cutaway && priority(p))) {
        const r = p.radius * 2 + 20
        c.translate(dx, dy)
        clipForeground(c, tops, p.depth - dy, p.base, p.foot.x - r - dx, p.foot.x + r - dx,
          p.body.y - r - dy, p.ground.y + r - dy, -dx, -dy)
        screen()
      }
      if (p.t.elevation) drawTether(c, p, view, selected.has(p.t.id))
      paint(p)
      c.restore()
    }
    drawNames(c, pieces, shown, over, grid, z, scene.battle.current, w, h)
  }
  c.save()
  c.transform(...view.matrix)
  if (!view.rise) {
    c.beginPath()
    c.rect(0, 0, width, height)
    c.clip()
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
  c.save()
  screen()
  for (const door of interactiveDoors(s, layer, over.live))
    drawDoorControl(c, door, doorPoint(s, door, view, cam), z, over.hoverDoor === door.id)
  c.restore()
  if (over.destination) {
    c.save()
    screen()
    c.translate(0, -groundHeight(terrain, over.destination) * z * view.lift)
    c.transform(...view.matrix)
    c.beginPath()
    c.setLineDash([4 / z, 3 / z])
    c.strokeStyle = over.blocked ? '#ff7373' : '#88f7dd'
    c.lineWidth = 2 / z
    c.arc(over.destination.x, over.destination.y, grid.size * 0.42, 0, Math.PI * 2)
    c.stroke()
    c.restore()
  }
  if (over.measure.length) {
    c.save()
    screen()
    const base = over.measure.map(p => view.project(p, groundHeight(terrain, p)))
    const route = over.spatial ? base.map((p, i) =>
      raisedPoint(p, view, (over.measure[i].elevation || 0) * grid.size * z)) : base
    if (route.some((p, i) => p !== base[i])) {
      c.strokeStyle = '#ffdf8bd4'
      c.lineWidth = 1.5
      c.setLineDash([4, 4])
      c.beginPath()
      path(c, base)
      route.forEach((p, i) => path(c, [base[i], p]))
      c.stroke()
      c.setLineDash([])
    }
    c.strokeStyle = '#211c10bb'
    c.lineWidth = 4
    c.beginPath()
    path(c, route)
    c.stroke()
    c.strokeStyle = '#ffdd7a'
    c.lineWidth = 2
    c.stroke()
    for (const p of route) {
      c.beginPath()
      c.arc(p.x, p.y, 4, 0, Math.PI * 2)
      c.fillStyle = '#ffe397'
      c.fill()
    }
    const p = route[route.length - 1]
    const label = over.spatial ? `斜距 ${spatialDistance(absoluteRoute(terrain, over.measure, grid), grid).total} ${grid.unit}` : measure(over.measure, grid)
    c.font = '500 12px system-ui'
    const pad = Math.min(w / 2, c.measureText(label).width / 2 + 12)
    tag(c, { x: clamp(p.x, pad, w - pad), y: clamp(p.y < 38 ? p.y + 24 : p.y - 24, 15, h - 15) }, label, 1, '#ffdc7b')
    c.restore()
  }
  if (over.box) {
    const [a, b] = over.box
    c.save()
    if (over.screenBox) screen()
    if (layer === 'wall' && a.x > b.x) c.setLineDash([6 / z, 4 / z])
    c.strokeStyle = '#88f7dd'
    c.lineWidth = over.screenBox ? 1 : 1 / z
    c.fillStyle = '#69fbdf29'
    c.fillRect(a.x, a.y, b.x - a.x, b.y - a.y)
    c.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y)
    c.restore()
  }
  for (const sig of [...over.live.signals, ...(over.local ? [over.local] : [])] as any[]) {
    if (sig.kind === 'focus' || sig.kind === 'thunder' || (sig.kind === 'cursor' && !over.cursors)) continue
    c.save()
    if (raised) {
      screen()
      c.translate(0, -groundHeight(raised, sig) * z * view.lift)
      c.transform(...view.matrix)
    }
    c.strokeStyle = `hsl(${(Array.from(String(sig.user)).reduce((n, ch) => n + ch.charCodeAt(0), 0) * 23) % 360},85%,68%)`
    c.beginPath()
    if (sig.points) path(c, sig.points)
    else if (sig.kind === 'cursor')
      path(c, [sig, { x: sig.x + 5 / z, y: sig.y + 15 / z }, { x: sig.x + 14 / z, y: sig.y + 9 / z }], true)
    else c.arc(sig.x, sig.y, (sig.kind === 'laser' ? 6 : 22) / z, 0, Math.PI * 2)
    if (view.rise) screen()
    c.lineWidth = view.rise ? 3 : 3 / z
    c.stroke()
    c.restore()
  }
  c.restore()
  const active = over.editing || over.draft || marks.find(m => m.id === over.selectedMark)
  if (active && (active.id === over.selectedMark || active.template)) {
    c.save()
    drawFrame(c, active, z, active.id === over.selectedMark, grid, view, w, h, pieces, terrain)
    c.restore()
  }
}
