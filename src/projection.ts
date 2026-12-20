import { clamp, maskSize, type Board, type Grid, type Piece, type Point, type State } from './model.ts'
import type { Overlay } from './render'

export type Camera = Point & { z: number; yaw: number; pitch: number; walls: boolean; cutaway: boolean }
export type View = { mode: 'top' | 'tilted' | 'isometric'; turn: number; pitch: number; walls: boolean; cutaway: boolean; backdrop: boolean }
export const defaultView = (): View => ({ mode: 'top', turn: 0, pitch: 45, walls: true, cutaway: true, backdrop: true })
export function viewAngles(view: View, flat = false) {
  return flat || view.mode === 'top' ? { yaw: 0, pitch: 90 } :
    { yaw: view.turn * 90 + (view.mode === 'isometric' ? 45 : 0), pitch: view.pitch }
}

// World pixels -> CSS pixels. DPR belongs only to the canvas backing store.
export function projection({ x, y, z, yaw, pitch }: Camera) {
  const rad = Math.PI / 180
  const cos = Math.cos(yaw * rad), sin = Math.sin(yaw * rad)
  const squash = Math.sin(pitch * rad)
  const lift = pitch === 90 ? 0 : Math.cos(pitch * rad)
  const rise = Math.min(1, lift * 1.35)
  const a = z * cos, b = z * sin * squash, c = -z * sin, d = z * cos * squash
  const matrix: [number, number, number, number, number, number] = [a, b, c, d, x, y]
  function project(p: Point, elevation = 0) {
    return { x: x + a * p.x + c * p.y, y: y + b * p.x + d * p.y - elevation * lift * z }
  }
  function unproject(p: Point) {
    const u = (p.x - x) / z, v = (p.y - y) / (z * squash)
    return { x: u * cos + v * sin, y: v * cos - u * sin }
  }
  function bounds({ width, height }: Pick<Board, 'width' | 'height'>) {
    const mid = project({ x: width / 2, y: height / 2 })
    const w = Math.abs(a) * width + Math.abs(c) * height
    const h = Math.abs(b) * width + Math.abs(d) * height
    return { x: mid.x - w / 2, y: mid.y - h / 2, w, h }
  }
  return { matrix, rise, squash, lift, project, unproject, bounds }
}
export type Projection = ReturnType<typeof projection>

export function anchorAt(cam: Camera, point: Point, screen: Point) {
  const offset = projection({ ...cam, x: 0, y: 0 }).project(point)
  return { x: screen.x - offset.x, y: screen.y - offset.y }
}
export function fitZoom(cam: Camera, board: Board, center: Point) {
  const { w, h } = projection({ ...cam, z: 1 }).bounds(board)
  const pad = cam.pitch === 90 ? 0 : 0.055
  return Math.min(center.x * 2 / w, center.y * 2 / h) * (1 - 2 * pad)
}

// Reuse the worker's sparse 3x3 edge samples for transient movement and deployment.
let details: Map<number, number> | undefined, lastEdges = ''
export function visibleAt(board: Board, mask: string, edges: string | undefined, p: Point) {
  if (!mask) return true
  const { step, cols, rows } = maskSize(board)
  const x = clamp(Math.floor(p.x * 3 / step), 0, cols * 3 - 1)
  const y = clamp(Math.floor(p.y * 3 / step), 0, rows * 3 - 1)
  const i = Math.floor(y / 3) * cols + Math.floor(x / 3)
  if (edges) {
    if (edges !== lastEdges || !details) {
      details = new Map()
      for (let j = 0; j < edges.length; j += 7)
        details.set(parseInt(edges.slice(j, j + 3), 36), parseInt(edges.slice(j + 3, j + 7), 36))
      lastEdges = edges
    }
    const bits = details.get(i)
    if (bits !== undefined) return ((bits >> (2 * (y % 3 * 3 + x % 3))) & 3) >= 2
  }
  return Number(mask[i]) >= 2
}

export function raisedPoint(ground: Point, view: Projection, elevationPx: number) {
  const offset = clamp(elevationPx * view.lift, -160, 160)
  return offset ? { x: ground.x, y: ground.y - offset } : ground
}

export function pieceAnchor(p: Point, radius: number, standee: boolean, view: Projection, elevationPx = 0) {
  const ground = view.project(p)
  const foot = raisedPoint(ground, view, elevationPx)
  const height = radius * (1 + (standee ? 0.48 * view.rise : 0))
  const lift = (height + radius * 0.09) * view.rise
  return { ground, foot, body: { x: foot.x, y: foot.y - lift }, height, lift }
}

// Project a two-sided card: its horizontal axis follows the base, while
// its top tips along the facing axis. Keep a narrow edge pickable side-on.
function lean(tilt: number, heading: number, view: Projection) {
  const angle = tilt * Math.PI / 180
  const bearing = heading * Math.PI / 180
  const sin = Math.sin(bearing), cos = Math.cos(bearing), depth = Math.sin(angle)
  let a = cos, b = sin * view.squash
  let c = depth * sin, d = Math.cos(angle) - depth * cos * view.squash
  const det = a * d - b * c
  if (Math.abs(det) < .12) {
    const delta = (det < 0 ? -.12 : .12) - det
    const width = a * a + b * b, height = c * c + d * d
    if (height > width) {
      a += delta * d / height
      b -= delta * c / height
    } else {
      c -= delta * b / width
      d += delta * a / width
    }
  }
  return { a, b, c, d, det: a * d - b * c }
}

export function bodyOffset(p: Point, pose: Pose) {
  const { body, foot, lean } = pose
  if (!lean) return { x: p.x - body.x, y: p.y - body.y }
  const x = p.x - foot.x, y = p.y - foot.y
  return { x: (x * lean.d - y * lean.c) / lean.det, y: (y * lean.a - x * lean.b) / lean.det + pose.lift }
}

export function poses(s: State, over: Overlay, grid: Grid, cam: Camera, view = projection(cam)) {
  const moving = new Map<string, Point & { size?: number }>(over.live.moving.map(m => [m.id, m.point]))
  const result = []
  for (const piece of s.scene.pieces) {
    const pose = over.drag[piece.id] || over.committing[piece.id] || moving.get(piece.id)
    const preview = over.posture?.[piece.id]
    const t = pose || preview ? { ...piece, ...pose, ...preview } : piece
    // Static snapshots are already filtered precisely. Recheck previews when the mask
    // changes without a new scene, including a GM looking through the player camera.
    if (view.rise && (!s.gm || s.preview) && (t.hidden || ((pose || over.live.mask) &&
        !visibleAt(s.board, over.live.mask || s.mask, over.live.mask ? over.live.edges : s.edges, t)))) continue
    const radius = t.size * grid.size * 0.46 * cam.z
    const elevationPx = (t.elevation || 0) * grid.size * cam.z
    const shadow = t.elevation ? Math.max(3, radius / Math.sqrt(1 + Math.abs(t.elevation) * 0.45)) : radius
    const anchor = pieceAnchor(t, radius, !!t.standee, view, elevationPx)
    const heading = cam.yaw + (t.rotation || 0)
    const transform = view.rise && (t.tilt || heading % 360) ? lean(t.tilt || 0, heading, view) : undefined
    const center = transform ? { x: anchor.foot.x - transform.c * anchor.lift, y: anchor.foot.y - transform.d * anchor.lift } : anchor.body
    result.push({ t, radius, shadow, lean: transform, center, ...anchor })
  }
  return result.sort((a, b) => a.t.layer - b.t.layer || (view.rise ?
    a.ground.y - b.ground.y || (a.t.elevation || 0) - (b.t.elevation || 0) : 0))
}
export type Pose = ReturnType<typeof poses>[number]
