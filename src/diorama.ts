import { clamp, maskSize, walls, type Board, type Collider, type Mark, type Point, type State } from './model.ts'
import { visibleWallRuns } from './collision'
import { visibleAt, type Camera, type Pose, type Projection } from './projection'
import type { Overlay } from './render'
import { wallProjector } from './terrainMesh'
import { clipForeground, type Foreground } from './terrainRender'

type Ctx = CanvasRenderingContext2D
type Surface = { segment: Collider; code: string; open: boolean }

function panel(c: Ctx, a: Point, b: Point, height: number, color: string) {
  c.beginPath()
  c.moveTo(a.x, a.y)
  c.lineTo(b.x, b.y)
  c.lineTo(b.x, b.y - height)
  c.lineTo(a.x, a.y - height)
  c.closePath()
  c.fillStyle = color
  c.fill()
}

export function drawPlinth(c: Ctx, board: Board, view: Projection, unit: number) {
  const { width: w, height: h } = board
  const corners = [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }].map(p => view.project(p))
  const depth = clamp(unit * 0.28, 6, 32) * view.lift
  for (let i = 0; i < 4; i++) {
    const a = corners[i], b = corners[(i + 1) % 4]
    if (a.x <= b.x) continue
    panel(c, a, b, -depth - 3, '#0a100f')
    panel(c, a, b, -depth, a.y > b.y ? '#475552' : '#34403e')
    panel(c, a, b, -depth * 0.18, '#89958c')
    panel(c, a, b, -depth * 0.07, '#d2d7c7')
  }
}

export function drawTether(c: Ctx, { ground, foot, shadow, t }: Pose, view: Projection, selected: boolean) {
  if (!t.elevation || ground === foot) return
  const color = t.elevation > 0 ? '#96e4ff' : '#ffbc88'
  c.save()
  c.globalAlpha = view.rise * (t.hidden ? 0.4 : selected ? 1 : 0.8)
  c.beginPath()
  c.ellipse(ground.x, ground.y, shadow, shadow * view.squash, 0, 0, 2 * Math.PI)
  c.fillStyle = '#07100f45'
  c.fill()
  c.strokeStyle = color
  c.lineWidth = selected ? 2 : 1
  c.stroke()
  c.beginPath()
  c.moveTo(ground.x, ground.y)
  c.lineTo(foot.x, foot.y)
  c.strokeStyle = '#07100fde'
  c.lineWidth = 3
  c.stroke()
  c.strokeStyle = color
  c.lineWidth = 1.5
  c.setLineDash([4, 3])
  c.stroke()
  c.restore()
}

export function drawBase(c: Ctx, pose: Pose, view: Projection, selected: boolean, active: boolean, hover: boolean) {
  const { foot, radius: r, t } = pose
  const ry = view.squash * r
  c.save()
  c.translate(foot.x, foot.y)
  c.globalAlpha *= view.rise
  if (!view.lightBase) {
    const edge = clamp(r * .14, 1.5, 6) * view.rise
    const disk = (offset: number, scale: number, fill: string) => {
      c.beginPath()
      c.ellipse(0, offset, r * scale, ry * scale, 0, 0, Math.PI * 2)
      c.fillStyle = fill
      c.fill()
    }
    if (!t.elevation) disk(edge * 1.4, 1.06, '#060d1059')
    disk(edge, 1, '#101719')
    disk(edge * .55, 1, '#34413f')
    disk(0, 1, active ? '#ffd064' : selected ? '#8fffe2' : t.color)
    disk(0, .92, '#17201f')
    disk(0, .82, '#35413e')
    c.beginPath()
    c.ellipse(0, 0, r * .82, ry * .82, 0, Math.PI, 2 * Math.PI)
    c.strokeStyle = '#ffffff38'
    c.lineWidth = 1
    c.stroke()
  } else if (!t.elevation) {
    c.beginPath()
    c.ellipse(0, 0, r * .85, ry * .85, 0, 0, Math.PI * 2)
    c.fillStyle = '#07100f38'
    c.fill()
  }
  if (active || selected || hover || (t.ring && t.ring !== 'none')) {
    c.strokeStyle = active ? '#ffe38c' : selected ? '#96ffe1' : hover ? '#cbfff1' : t.color
    c.lineWidth = active || selected ? 2 : 1
    if (t.ring === 'dotted' || t.ring === 'dashed') c.setLineDash(t.ring === 'dotted' ? [2, 3] : [7, 4])
    c.beginPath()
    c.ellipse(0, 0, r, ry, 0, 0, Math.PI * 2)
    if (selected || active) {
      c.fillStyle = active ? '#ffd0641a' : '#8fffe21a'
      c.fill()
    }
    c.stroke()
  }
  c.restore()
}

// Project the bearing onto the footprint, keeping the tip legible at low pitch.
export function drawFacing(c: Ctx, pose: Pose, view: Projection, selected: boolean, active: boolean, turning: boolean) {
  const { heading, radius: r, t } = pose
  const x = Math.sin(heading), y = -Math.cos(heading) * view.squash
  const size = clamp(r * .22, 3, 7)
  c.save()
  c.globalAlpha *= view.rise * (selected || active || t.angle < 360 ? 1 : .7)
  c.strokeStyle = '#10231f'
  c.fillStyle = active ? '#ffe38c' : selected ? '#96ffe1' : '#ecfff9'
  c.lineJoin = 'round'
  if (selected || turning) {
    const start = heading - Math.PI / 2
    c.beginPath()
    c.ellipse(0, 0, r, r * view.squash, 0, start - .44, start + .44)
    c.lineWidth = 4
    c.stroke()
    c.save()
    c.strokeStyle = c.fillStyle
    c.lineWidth = 2
    c.stroke()
    c.restore()
  }
  if (turning) {
    c.beginPath()
    for (let i = 0; i < 24; i++) {
      const a = heading - t.rotation * Math.PI / 180 + i * Math.PI / 12
      const outer = r + (i % 6 ? 4 : 7)
      c.moveTo(r * Math.sin(a), -r * view.squash * Math.cos(a))
      c.lineTo(outer * Math.sin(a), -outer * view.squash * Math.cos(a))
    }
    c.lineWidth = 1.5
    c.stroke()
  }
  c.translate(r * x, r * y)
  c.rotate(Math.atan2(y, x))
  c.beginPath()
  c.moveTo(size, 0)
  c.lineTo(-size * .6, size * .75)
  c.lineTo(-size * .6, -size * .75)
  c.closePath()
  c.lineWidth = 1.5
  c.stroke()
  c.fill()
  c.restore()
}

// No wall IDs or concealed endpoints are needed in the player's render list.
const surfaceCache = new WeakMap<object, Surface[]>()
function surfaces(s: State, marks: Mark[]) {
  const gm = s.gm && !s.preview
  const key = gm ? marks : s.scene
  const cached = surfaceCache.get(key)
  if (cached) return cached
  const out: Surface[] = []
  if (gm) {
    for (const m of marks) {
      if (!walls.includes(m.kind) || (m.kind === 'wall' && m.open)) continue
      const [a, b] = m.points
      if (!b) continue
      const code = m.kind === 'door' ? 'd' : m.kind === 'window' ? m.open ? 'g' : 's' : 'w'
      out.push({ segment: [a.x, a.y, b.x, b.y], code, open: m.open })
    }
  } else {
    const { colliders, surfaces, openDoors } = s.scene
    if (surfaces) colliders?.forEach((segment, i) => out.push({ segment, code: surfaces[i], open: false }))
    for (const segment of openDoors || []) out.push({ segment, code: 'd', open: true })
  }
  surfaceCache.set(key, out)
  return out
}

let clipped: { source: Surface[]; mask: string; edges?: string; runs: Surface[] } | undefined
function liveSurfaces(s: State, marks: Mark[], { mask, edges }: Overlay['live']) {
  const source = surfaces(s, marks)
  if (!mask || (s.gm && !s.preview)) return source
  if (clipped && clipped.source === source && clipped.mask === mask && clipped.edges === edges) return clipped.runs
  const runs: Surface[] = []
  const { step } = maskSize(s.board)
  const seen = (p: Point) => visibleAt(s.board, mask, edges, p)
  for (const { segment: [x, y, u, v], code, open } of source)
    visibleWallRuns({ x, y }, { x: u, y: v }, step, seen, segment => runs.push({ segment, code, open }))
  clipped = { source, mask, edges, runs }
  return runs
}

type DoorMotion = { from: number; to: number; start: number }
const doorMotion = new Map<string, DoorMotion>()
const elevatedWalls = wallProjector<Surface>()
let audience = ''
function opening(m: DoorMotion, now: number) {
  const t = clamp((now - m.start) / 260, 0, 1)
  return m.from + (m.to - m.from) * t * t * (3 - 2 * t)
}

export function drawWalls(c: Ctx, s: State, marks: Mark[], cam: Camera, view: Projection, over: Overlay,
  pieces: Pose[], width: number, height: number, invalidate: () => void, tops?: Foreground) {
  const sceneKey = `${s.board.id}:${s.uid}:${s.gm}:${s.preview}`
  if (sceneKey !== audience) {
    audience = sceneKey
    doorMotion.clear()
  }
  const now = performance.now(), unit = cam.z * s.scene.grid.size
  const wallHeight = unit * 0.56 * view.lift
  const focus = cam.cutaway ? pieces.filter(p => p.t.id === over.hover || over.selected.includes(p.t.id) ||
    p.t.id === s.scene.battle.current) : []
  const visibleDoors = new Set<string>()
  const segments = []
  const terrain = over.terrain ?? s.scene.terrain
  const source = liveSurfaces(s, marks, over.live)
  const runs: (Surface & { h?: number })[] = terrain?.data ? elevatedWalls(source, terrain, s.board) : source
  for (const run of runs) {
    const { segment, code, open, h: base = 0 } = run
    const [x, y, u, v] = segment
    const a = view.project({ x, y }, base), b = view.project({ x: u, y: v }, base)
    let h = wallHeight
    if (code === 'd') {
      const key = segment.join(',')
      visibleDoors.add(key)
      const to = open ? 0 : 1
      let m = doorMotion.get(key)
      if (!m || to !== m.to) {
        const from = m && !matchMedia('(prefers-reduced-motion: reduce)').matches ? opening(m, now) : to
        doorMotion.set(key, m = { from, to, start: now })
      }
      if (m.from !== to && now - m.start < 260) invalidate()
      h *= opening(m, now) * 1.14
    }
    if (Math.max(a.x, b.x) < -8 || Math.min(a.x, b.x) > width + 8 ||
        Math.max(a.y, b.y) < -8 || Math.min(a.y, b.y) - h > height + 8) continue
    const faded = focus.some(({ foot, radius }) => {
      const dx = b.x - a.x, dy = b.y - a.y
      const k = clamp(((foot.x - a.x) * dx + (foot.y - a.y) * dy) / (dx * dx + dy * dy || 1), 0, 1)
      const dist = a.y + k * dy - foot.y
      return Math.abs(a.x + k * dx - foot.x) < radius && dist >= -radius * 0.3 && dist < h + radius
    })
    segments.push({ a, b, h: faded ? h * 0.22 : h, code, faded, base, depth: (a.y + b.y) / 2 + base * view.lift * cam.z })
  }
  for (const key of doorMotion.keys()) if (!visibleDoors.has(key)) doorMotion.delete(key)
  c.save()
  c.lineCap = 'round'
  const rim = clamp(unit * 0.11, 1.3, 9) * view.rise
  for (const { a, b, h, code, faded, base, depth } of segments.sort((a, b) => a.depth - b.depth)) {
    if (tops) {
      c.save()
      // Keep subtractive terrain clips local to the wall run, not the entire viewport.
      const pad = Math.ceil(rim + 2)
      c.beginPath()
      c.rect(Math.min(a.x, b.x) - pad, Math.min(a.y, b.y) - h - pad,
        Math.abs(a.x - b.x) + 2 * pad, Math.abs(a.y - b.y) + h + 2 * pad)
      c.clip()
      clipForeground(c, tops, depth, base, Math.min(a.x, b.x) - rim, Math.max(a.x, b.x) + rim,
        Math.min(a.y, b.y) - h - rim, Math.max(a.y, b.y) + rim)
    }
    const door = code === 'd', glass = code === 'g' || code === 's'
    const top = door ? '#f5c57d' : glass ? '#9cd5df' : '#b3bbac'
    c.globalAlpha = view.rise * (faded ? 0.36 : 1)
    const stroke = (offset: number, color: string, size: number) => {
      c.beginPath()
      c.moveTo(a.x, a.y - offset)
      c.lineTo(b.x, b.y - offset)
      c.strokeStyle = color
      c.lineWidth = size
      c.stroke()
    }
    stroke(0, '#08131392', rim * 1.6)
    panel(c, a, b, h, door ? '#88502b' : glass ? code === 'g' ? '#75def42e' : '#38535e' :
      (b.y - a.y) * (b.x - a.x) > 0 ? '#4d5c58' : '#3a4746')
    if (h > 2) {
      c.lineWidth = rim
      c.strokeStyle = door ? '#513522' : '#273736'
      c.beginPath()
      for (const p of [a, b]) {
        c.moveTo(p.x, p.y)
        c.lineTo(p.x, p.y - h)
      }
      c.stroke()
      if (door || glass) stroke(h * 0.45, top, Math.max(1, rim / 3))
      stroke(h, '#1b2728', rim + 1.5)
    }
    stroke(h, top, h > 2 ? rim : 1)
    if (tops) c.restore()
  }
  c.restore()
}
