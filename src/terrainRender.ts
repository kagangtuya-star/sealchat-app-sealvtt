import type { Board, Point } from './model.ts'
import type { Pose, Projection } from './projection.ts'
import { cellOrigin, heights, type Terrain } from './terrain.ts'
import { brushCells, brushValue, type Brush } from './terrainBrush.ts'
import { clipPolygon, footprint, terrainMesh, type Side } from './terrainMesh.ts'
import { backdropUrl, image } from './assets'

type Ctx = CanvasRenderingContext2D
function polygon(path: Path2D | Ctx, points: Point[]) {
  if (points.length < 3) return
  path.moveTo(points[0].x, points[0].y)
  for (let i = 1; i < points.length; i++) path.lineTo(points[i].x, points[i].y)
  path.closePath()
}

const tiles = new Map<string, HTMLCanvasElement>()
const patterns = new WeakMap<HTMLCanvasElement | HTMLImageElement, CanvasPattern>()
let edgeMap: { image: HTMLImageElement; canvas: HTMLCanvasElement; key: string } | undefined
function edgeTexture(bg: HTMLImageElement, board: Board, size: number) {
  // Pre-filter fine lines in floor plans before stretching them over a tall cliff.
  const scale = Math.min(3 / size, 1024 / Math.max(board.width, board.height))
  const key = `${board.width}:${board.height}:${scale}`
  if (edgeMap?.image === bg && edgeMap.key === key) return edgeMap.canvas
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(board.width * scale)
  canvas.height = Math.ceil(board.height * scale)
  const c = canvas.getContext('2d')!
  c.imageSmoothingQuality = 'high'
  c.drawImage(bg, 0, 0, canvas.width, canvas.height)
  edgeMap = { image: bg, canvas, key }
  return canvas
}

function courses(material: Terrain['material']) {
  const cached = tiles.get(material)
  if (cached) return cached
  const tile = document.createElement('canvas')
  tile.width = tile.height = 256
  const c = tile.getContext('2d')!
  const wood = material === 'wood', brick = material === 'brick'
  const colors = wood ? ['#95704d', '#815639', '#af855b', '#946544'] :
    brick ? ['#ad7356', '#9a5b46', '#bf8868', '#a76f54'] : ['#898981', '#727775', '#92928a', '#808480']
  let seed = 41
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647
  c.fillStyle = wood ? '#382c22' : '#393a36'
  c.fillRect(0, 0, 256, 256)
  const height = brick || wood ? 32 : 256 / 6
  for (let row = 0; row * height < 256; row++) {
    const y = Math.round(row * height), count = wood ? 2 : brick ? 4 : 2 + Math.floor(random() * 3)
    const shift = brick ? row % 2 * 32 : Math.floor(random() * 96)
    for (let i = 0; i < count; i++) {
      const start = Math.round(i * 256 / count), width = Math.round((i + 1) * 256 / count) - start
      const color = colors[Math.floor(random() * colors.length)]
      for (const x of [start + shift, start + shift - 256]) {
        c.fillStyle = color
        c.fillRect(x, y, width - 3, height - 3)
        c.fillStyle = '#fff5d83d'
        c.fillRect(x, y, width - 3, 2)
        c.fillStyle = '#15141440'
        c.fillRect(x + 1, y + height - 6, width - 4, 3)
        if (wood) {
          c.fillRect(x + 5, y + 8, 3, 3)
          c.fillRect(x + 5, y + 20, 3, 3)
        }
      }
    }
  }
  for (let i = 0; i < (wood ? 410 : 2500); i++) {
    c.fillStyle = random() < .5 ? '#fcf5cb1a' : '#1a160f21'
    c.fillRect(random() * 256, random() * 256, wood ? random() * 56 : 2, wood ? 1 : 2)
  }
  tiles.set(material, tile)
  return tile
}

function face(c: Ctx, t: Terrain, board: Board, edge: Side, a: Point, b: Point, low: number, high: number,
  view: Projection, bg: HTMLImageElement | undefined, stone: HTMLImageElement | undefined, dark: boolean) {
  const dx = edge.b.x - edge.a.x, dy = edge.b.y - edge.a.y
  const length = Math.hypot(dx, dy), depth = high - low
  c.save()
  c.transform((b.x - a.x) / length, (b.y - a.y) / length, 0, view.z * view.lift, a.x, a.y - high * view.z * view.lift)
  c.fillStyle = t.material === 'solid' ? t.color : '#695e51'
  c.fillRect(0, 0, length, depth)
  const tile = t.material === 'solid' ? undefined : t.material === 'rock' ? stone : courses(t.material)
  if (tile) {
    const pattern = patterns.get(tile) ?? c.createPattern(tile, 'repeat')
    if (pattern) {
      patterns.set(tile, pattern)
      c.save()
      const scale = t.size * 2 * ((t.patternScale ?? 100) / 100) / tile.width
      // Anchor both tile axes in world space, including split faces and chunk borders.
      const along = (edge.a.x * dx + edge.a.y * dy) / length
      c.translate(-along, high)
      c.scale(scale, scale)
      c.fillStyle = pattern
      c.fillRect(along / scale, -high / scale, length / scale, depth / scale)
      c.restore()
    }
  }
  if (bg && t.material === 'map') {
    // Rotate the map edge onto the local X axis, stretching a narrow inward strip vertically.
    c.save()
    c.beginPath()
    c.rect(0, 0, length, depth)
    c.clip()
    const stretch = (edge.h - edge.low) / (t.size * .38)
    c.translate(0, high - edge.h)
    c.transform(dx / length, -dy / length * stretch, dy / length, dx / length * stretch, 0, 0)
    c.globalAlpha = .48
    c.drawImage(edgeTexture(bg, board, t.size), -edge.a.x, -edge.a.y, board.width, board.height)
    c.restore()
  }
  const shade = c.createLinearGradient(0, high - edge.h, 0, high - edge.low)
  shade.addColorStop(0, '#12171318')
  shade.addColorStop(.68, '#10151b68')
  shade.addColorStop(1, '#090e11ae')
  c.fillStyle = shade
  c.fillRect(0, 0, length, depth)
  if (dark || b.y > a.y) {
    c.fillStyle = dark ? '#070b11bf' : '#10182038'
    c.fillRect(0, 0, length, depth)
  }
  if (high === edge.h) {
    c.fillStyle = '#fff1cf59'
    c.fillRect(0, 0, length, Math.min(depth, 1.2 / (view.z * view.lift)))
  }
  c.restore()
}

type Occluder = { projected: Point[]; h: number; lift: number; min: number; max: number }
export type Foreground = Map<number, Occluder[]>
const column = (x: number) => Math.floor(x / 96)
type ProjectedEdge = { edge: Side; a: Point; b: Point }
type TerrainView = {
  mesh: ReturnType<typeof terrainMesh>; key: string; tops: Map<number, Path2D>
  sides: ProjectedEdge[]; levels: number[]; index: Foreground
}
let cachedView: TerrainView | undefined

function projectTerrain(t: Terrain, board: Board, view: Projection, w: number, h: number) {
  const mesh = terrainMesh(t, board)
  const key = [...view.matrix, view.lift, w, h].join(':')
  if (cachedView?.mesh === mesh && cachedView.key === key) return cachedView
  const tops = new Map<number, Path2D>()
  const index: Foreground = new Map()
  const lift = view.z * view.lift
  for (const top of mesh.tops) {
    const projected = top.points.map(p => view.project(p)), dy = top.h * lift
    if (projected.every(p => p.x < 0) || projected.every(p => p.x > w) ||
      projected.every(p => p.y < 0) || projected.every(p => p.y - dy > h)) continue
    const xs = projected.map(p => p.x), min = Math.min(...xs), max = Math.max(...xs)
    const item = { projected, h: top.h, lift: dy, min, max }
    for (let i = column(Math.max(0, min)); i <= column(Math.min(w, max)); i++) {
      const group = index.get(i)
      if (group) group.push(item)
      else index.set(i, [item])
    }
    if (projected.every(p => p.y < dy)) continue
    let path = tops.get(top.h)
    if (!path) tops.set(top.h, path = new Path2D())
    polygon(path, projected.map(p => ({ x: p.x, y: p.y - dy })))
  }
  const sides: ProjectedEdge[] = []
  const levels = new Set(tops.keys())
  for (const edge of mesh.sides) {
    const a = view.project(edge.a), b = view.project(edge.b)
    if (a.x - b.x < .01 || a.x < 0 || b.x > w || Math.max(a.y, b.y) < edge.low * lift ||
      Math.min(a.y, b.y) - edge.h * lift > h) continue
    levels.add(edge.h)
    sides.push({ edge, a, b })
  }
  sides.sort((u, v) => u.a.y + u.b.y - v.a.y - v.b.y)
  cachedView = { mesh, key, tops, sides, index, levels: [...levels].sort((a, b) => a - b) }
  return cachedView
}

// Paint onto the receiving plane, inside its existing plateau clip. Higher
// levels cover the inside of corners without any full-canvas blur pass.
function contact(c: Ctx, board: Board, t: Terrain, view: Projection, sides: ProjectedEdge[], level: number) {
  if (t.size * view.z < 12) return
  c.save()
  c.translate(0, -level * view.z * view.lift)
  c.transform(...view.matrix)
  if (!level) {
    c.beginPath()
    c.rect(0, 0, board.width, board.height)
    c.clip()
  }
  for (const { edge } of sides) {
    if (edge.low !== level) continue
    const dx = edge.b.x - edge.a.x, dy = edge.b.y - edge.a.y, length = Math.hypot(dx, dy)
    const width = Math.min(t.size * .34, (edge.h - level) * .32)
    c.save()
    c.transform(dx / length, dy / length, dy / length, -dx / length, edge.a.x, edge.a.y)
    const shade = c.createLinearGradient(0, 0, 0, width)
    shade.addColorStop(0, '#080e16a6')
    shade.addColorStop(.35, '#0d131b4a')
    shade.addColorStop(1, '#0d131b00')
    c.fillStyle = shade
    c.fillRect(0, 0, length, width)
    c.restore()
  }
  c.restore()
}

// At overview scale individual mortar joints are subpixel. Batch the exposed
// faces by material and orientation instead of stretching thousands of tiles.
function overviewFaces(c: Ctx, t: Terrain, sides: ProjectedEdge[], low: number, high: number,
  lift: number, seen?: (p: Point) => boolean) {
  const groups = new Map<string, Path2D>()
  const color = { map: '#73746b', brick: '#a76b51', solid: t.color, wood: '#96704f', stone: '#818582', rock: '#74726d' }[t.material]
  for (const { edge, a, b } of sides) {
    if (edge.h < high || edge.low >= high) continue
    const dark = seen && !seen({ x: (edge.a.x + edge.b.x) / 2, y: (edge.a.y + edge.b.y) / 2 })
    const shade = dark ? '#171c23' : b.y > a.y ? '#10182077' : '#1018203d'
    let path = groups.get(shade)
    if (!path) groups.set(shade, path = new Path2D())
    const top = high * lift, bottom = Math.max(edge.low, low) * lift
    path.moveTo(a.x, a.y - bottom)
    path.lineTo(a.x, a.y - top)
    path.lineTo(b.x, b.y - top)
    path.lineTo(b.x, b.y - bottom)
    path.closePath()
  }
  for (const [shade, path] of groups) {
    c.fillStyle = color
    c.fill(path)
    c.fillStyle = shade
    c.fill(path)
  }
}

const patches: HTMLCanvasElement[] = []
// Only copy small, already fog-masked regions at the subject's ground level.
// Reapply them through the nearer silhouettes, with a soft falloff at the rim.
function captureGround(c: Ctx, index: Foreground, p: Pose, slot: number, dpr: number) {
  const radius = Math.max(24, p.radius * 2.45), x = p.foot.x, y = p.foot.y - p.lift * .45
  const left = x - radius, top = y - radius
  if (left * dpr > c.canvas.width || top * dpr > c.canvas.height || x + radius < 0 || y + radius < 0) return
  let mask: Path2D | undefined
  silhouettes(index, p.depth, p.base, left, x + radius, top, y + radius, outline => {
    mask ??= new Path2D()
    polygon(mask, outline)
  })
  if (!mask) return
  const patch = patches[slot] ??= document.createElement('canvas')
  const size = Math.min(512, Math.ceil(2 * radius * dpr))
  if (patch.width !== size) patch.width = patch.height = size
  const ctx = patch.getContext('2d')!
  ctx.clearRect(0, 0, size, size)
  ctx.drawImage(c.canvas, left * dpr, top * dpr, 2 * radius * dpr, 2 * radius * dpr, 0, 0, size, size)
  const r = size / 2
  const fade = ctx.createRadialGradient(r, r, r * .38, r, r, r)
  fade.addColorStop(0, 'rgba(0,0,0,.84)')
  fade.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.save()
  ctx.globalCompositeOperation = 'destination-in'
  ctx.fillStyle = fade
  ctx.fillRect(0, 0, size, size)
  ctx.restore()
  return () => {
    c.save()
    c.clip(mask!)
    c.drawImage(patch, left, top, 2 * radius, 2 * radius)
    c.restore()
  }
}

export function drawTerrain(c: Ctx, t: Terrain, board: Board, view: Projection, w: number, h: number,
  bg: HTMLImageElement | undefined, invalidate: () => void, ground: (height: number) => void,
  focus: Pose[], dpr: number, seen?: (p: Point) => boolean) {
  const { tops, sides, levels, index } = projectTerrain(t, board, view, w, h)
  const stone = t.material === 'rock' ? image(backdropUrl('Stone'), invalidate) : undefined
  const reveals: (() => void)[] = []
  function capture(level: number) {
    for (const p of focus) {
      if (p.base !== level || reveals.length >= 4) continue
      const reveal = captureGround(c, index, p, reveals.length, dpr)
      if (reveal) reveals.push(reveal)
    }
  }
  contact(c, board, t, view, sides, 0)
  capture(0)
  // At a given pixel, greater elevation is closer to this orthographic camera.
  // Split cliffs at intervening levels so a low foreground ledge hides only their bottom.
  let prev = 0
  for (const level of levels) {
    if (t.size * view.z < 12) overviewFaces(c, t, sides, prev, level, view.z * view.lift, seen)
    else for (const { edge, a, b } of sides) {
      const low = Math.max(prev, edge.low)
      if (edge.h < level || low >= level) continue
      const dark = !!seen && !seen({ x: (edge.a.x + edge.b.x) / 2, y: (edge.a.y + edge.b.y) / 2 })
      face(c, t, board, edge, a, b, low, level, view, seen ? undefined : bg, stone, dark)
    }
    const path = tops.get(level)
    if (path) {
      c.save()
      c.clip(path)
      ground(level)
      contact(c, board, t, view, sides, level)
      c.restore()
      capture(level)
    }
    prev = level
  }
  for (const reveal of reveals) reveal()
  return index
}

// Subtract the silhouette of each taller prism in front of the subject. Clipping
// horizontally at its world depth prevents rear ledges hiding a foreground token.
function silhouettes(index: Foreground, depth: number, base: number,
  left: number, right: number, top: number, bottom: number, visit: (outline: Point[]) => void) {
  const start = column(Math.max(0, left)), end = column(right)
  for (let i = start; i <= end; i++) for (const tile of index.get(i) ?? []) {
    if (tile.h <= base || tile.max < left || tile.min > right || (i > start && column(tile.min) < i)) continue
    const { projected, lift } = tile
    if (projected.every(p => p.y <= depth) || projected.every(p => p.y - lift > bottom)) continue
    const front = clipPolygon(projected, p => p.y - depth)
    if (front.length < 3) continue
    // A vertical sweep of a convex polygon has the upper chain of its top
    // and the lower chain of its base, connected at the two X extrema.
    const outline: Point[] = []
    for (let j = 0; j < front.length; j++) {
      const a = front[j], b = front[(j + 1) % front.length]
      const dy = a.x <= b.x ? lift : 0
      outline.push({ x: a.x, y: a.y - dy }, { x: b.x, y: b.y - dy })
    }
    if (outline.every(p => p.y < top)) continue
    visit(outline)
  }
}

export function clipForeground(c: Ctx, index: Foreground, depth: number, base: number,
  left: number, right: number, top: number, bottom: number, x = 0, y = 0) {
  silhouettes(index, depth, base, left, Math.min(x + c.canvas.width, right), top, bottom, outline => {
    c.beginPath()
    c.rect(x - 1, y - 1, c.canvas.width + 2, c.canvas.height + 2)
    polygon(c, outline)
    c.clip('evenodd')
  })
}

export type TerrainTool = { mode: string; brush: Brush; painting: boolean }
export function drawTerrainGuide(c: Ctx, t: Terrain, board: Board, view: Projection,
  w: number, h: number, tool?: TerrainTool, hover?: number) {
  const cells = heights(t), size = t.size * view.z
  if (!view.rise) {
    c.save()
    c.transform(...view.matrix)
    c.beginPath()
    c.rect(0, 0, board.width, board.height)
    c.clip()
    c.lineWidth = 1 / view.z
    c.strokeStyle = '#cbfff45c'
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.font = `bold ${Math.min(size * .38, 14) / view.z}px system-ui`
    const from = view.unproject({ x: 0, y: 0 }), to = view.unproject({ x: w, y: h })
    const left = Math.max(0, Math.floor((from.x - t.x) / t.size)), right = Math.min(t.cols, Math.ceil((to.x - t.x) / t.size))
    const first = Math.max(0, Math.floor((from.y - t.y) / t.size)), last = Math.min(t.rows, Math.ceil((to.y - t.y) / t.size))
    for (let y = first; y < last; y++) for (let x = left; x < right; x++) {
      const i = y * t.cols + x, v = cells[i], a = cellOrigin(t, i)
      if (size > 8) c.strokeRect(a.x, a.y, t.size, t.size)
      if (!v) continue
      c.beginPath()
      polygon(c, footprint(t, board, i, v >> 5))
      c.fillStyle = `hsla(${168 - Math.min(140, (v & 31) * 10)},72%,42%,.48)`
      c.fill()
      if (size >= 23) {
        c.fillStyle = '#0d191bd9'
        c.fillRect(a.x + t.size * .17, a.y + t.size * .29, t.size * .66, t.size * .42)
        c.fillStyle = '#fff'
        c.fillText(String((v & 31) / 2), a.x + t.size / 2, a.y + t.size / 2, t.size * .62)
      }
    }
    c.restore()
  }
  if (!tool || hover === undefined || hover < 0 || hover >= cells.length) return
  const { mode, brush, painting } = tool
  const preview = (v: number) => painting ? v : brushValue(v, mode, brush)
  const prior = cells[hover] & 31, next = preview(cells[hover]) & 31
  const erase = mode === 'terrainErase' || next < prior
  const ink = erase ? '#ffb18b' : '#acffea'
  c.save()
  c.beginPath()
  brushCells(t, hover, mode, brush, i => {
    const v = cells[i], corner = mode === 'terrainCut' ? brush.corner : (preview(v) || v) >> 5
    polygon(c, footprint(t, board, i, corner).map(p => view.project(p, (v & 31) * t.size / 2)))
  })
  c.fillStyle = erase ? '#ff83443d' : '#8affe139'
  c.fill()
  c.strokeStyle = ink
  c.lineWidth = 1.5
  c.stroke()
  const a = cellOrigin(t, hover)
  const center = view.project({ x: a.x + t.size / 2, y: a.y + t.size / 2 }, prior * t.size / 2)
  const label = prior === next ? `${prior / 2} 格` : `${prior / 2} → ${next / 2} 格`
  c.font = '600 12px system-ui'
  const width = Math.ceil(c.measureText(label).width) + 16
  const x = Math.max(3, Math.min(w - width - 3, center.x - width / 2))
  const y = Math.max(3, Math.min(h - 26, center.y - Math.max(22, size * .6) - 25))
  c.beginPath()
  c.roundRect(x, y, width, 22, 4)
  c.fillStyle = '#0c1918ed'
  c.fill()
  c.fillStyle = ink
  c.textBaseline = 'middle'
  c.textAlign = 'center'
  c.fillText(label, x + width / 2, y + 11)
  c.restore()
}
