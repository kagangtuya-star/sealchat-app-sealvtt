import { clamp, maskSize, type Board, type Grid, type Piece, type Point, type State } from './model.ts'
import type { Overlay } from './render'
import { groundHeight, type Terrain } from './terrain.ts'
import { terrainMesh } from './terrainMesh.ts'

export type Camera = Point & { z: number; yaw: number; pitch: number; walls: boolean; cutaway: boolean; lightBase?: boolean }
export type View = { mode: 'top' | 'tilted' | 'isometric'; turn: number; pitch: number; walls: boolean; cutaway: boolean; backdrop: boolean; bubbles: boolean; lightBase: boolean }
export const defaultView = (): View => ({ mode: 'top', turn: 0, pitch: 45, walls: true, cutaway: true, backdrop: true, bubbles: true, lightBase: false })
export function viewAngles(view: View, flat = false) {
  return flat || view.mode === 'top' ? { yaw: 0, pitch: 90 } :
    { yaw: view.turn * 90 + (view.mode === 'isometric' ? 45 : 0), pitch: view.pitch }
}

// World pixels -> CSS pixels. DPR belongs only to the canvas backing store.
export function projection({ x, y, z, yaw, pitch, lightBase = false }: Camera) {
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
  function unproject(p: Point, elevation = 0) {
    const u = (p.x - x) / z, v = (p.y - y + elevation * lift * z) / (z * squash)
    return { x: u * cos + v * sin, y: v * cos - u * sin }
  }
  function bounds({ width, height }: Pick<Board, 'width' | 'height'>) {
    const mid = project({ x: width / 2, y: height / 2 })
    const w = Math.abs(a) * width + Math.abs(c) * height
    const h = Math.abs(b) * width + Math.abs(d) * height
    return { x: mid.x - w / 2, y: mid.y - h / 2, w, h }
  }
  return { matrix, rise, squash, lift, project, unproject, bounds, z, lightBase }
}
export type Projection = ReturnType<typeof projection>

export function anchorAt(cam: Camera, point: Point, screen: Point) {
  const offset = projection({ ...cam, x: 0, y: 0 }).project(point)
  return { x: screen.x - offset.x, y: screen.y - offset.y }
}
export function fitZoom(cam: Camera, board: Board, center: Point, terrain?: Terrain) {
  const view = projection({ ...cam, z: 1 })
  const { w, h, y } = view.bounds(board)
  let extra = 0
  if (view.rise && terrain?.data) {
    for (const tile of terrainMesh(terrain, board).tops)
      for (const p of tile.points) extra = Math.max(extra, y - view.project(p, tile.h).y)
  }
  const pad = cam.pitch === 90 ? 0 : 0.055
  return Math.min(center.x * 2 / w, center.y * 2 / (h + 2 * extra)) * (1 - 2 * pad)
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

export function pieceAnchor(p: Point, radius: number, standee: boolean, view: Projection, elevationPx = 0, base = 0) {
  const ground = view.project(p, base)
  const foot = raisedPoint(ground, view, elevationPx)
  const height = radius * (1 + (standee ? 0.48 * view.rise : 0))
  const lift = (height + radius * 0.09) * view.rise
  return { ground, foot, body: { x: foot.x, y: foot.y - lift }, height, lift }
}

// A two-sided miniature pivots at the foot. Limit foreshortening near edge-on.
export function pieceTransform(tilt: number, heading: number, view: Projection) {
  if (!view.rise || (!tilt && !(heading % (2 * Math.PI)))) return
  const angle = tilt * Math.PI / 180
  const depth = Math.sin(angle)
  const sin = Math.sin(heading), cos = Math.cos(heading)
  let a = (cos < 0 ? -1 : 1) * Math.max(.34, Math.abs(cos))
  let b = sin * view.squash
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
    const base = groundHeight(over.terrain ?? s.scene.terrain, t)
    const anchor = pieceAnchor(t, radius, !!t.standee, view, elevationPx, base)
    const heading = (cam.yaw + (t.rotation || 0)) * Math.PI / 180
    const transform = pieceTransform(t.tilt || 0, heading, view)
    const center = transform ? { x: anchor.foot.x - transform.c * anchor.lift, y: anchor.foot.y - transform.d * anchor.lift } : anchor.body
    result.push({ t, radius, shadow, heading, footprintY: radius * view.squash,
      lean: transform, center, base, depth: view.project(t).y, ...anchor })
  }
  return result.sort((a, b) => a.t.layer - b.t.layer || (view.rise ?
    a.depth - b.depth || (a.t.elevation || 0) - (b.t.elevation || 0) : 0))
}
export type Pose = ReturnType<typeof poses>[number]

// Interpolate only the displayed height. The authoritative base, range tests,
// movement path and drag RPCs always use the actual surface under the token.
export function stepMotion() {
  const changes = new Map<string, { from: number; to: number; start: number }>()
  function at(id: string, base: number, now: number) {
    const change = changes.get(id)
    if (!change) return base
    const k = clamp((now - change.start) / 135, 0, 1)
    return change.from + (change.to - change.from) * k * k * (3 - 2 * k)
  }
  function move(before: Pose[], after: Pose[], size: number, now: number) {
    const previous = new Map(before.map(p => [p.t.id, p]))
    for (const { t, base } of after) {
      const old = previous.get(t.id)
      previous.delete(t.id)
      if (!old) continue
      const d = Math.hypot(t.x - old.t.x, t.y - old.t.y)
      if (d > 2 * size || (base !== old.base && !d)) changes.delete(t.id)
      else if (base !== old.base) changes.set(t.id, { from: at(t.id, old.base, now), to: base, start: now })
    }
    for (const id of previous.keys()) changes.delete(id)
  }
  function sample(list: Pose[], view: Projection, now: number) {
    for (const [id, change] of changes) if (now >= change.start + 135) changes.delete(id)
    if (!changes.size) return list
    return list.map(p => {
      const dy = (p.base - at(p.t.id, p.base, now)) * view.lift * view.z
      if (!dy) return p
      const shift = ({ x, y }: Point) => ({ x, y: y + dy })
      const ground = shift(p.ground)
      return { ...p, ground, foot: p.foot === p.ground ? ground : shift(p.foot), body: shift(p.body), center: shift(p.center) }
    })
  }
  return { move, sample, reset: () => changes.clear(), active: () => changes.size > 0 }
}
