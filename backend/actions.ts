import {
  battle,
  backdropMaterials,
  clamp,
  maxTokenTilt,
  defaultMoveSpeed,
  distance,
  drawings,
  effects,
  fogs,
  piece,
  privileged,
  ringStyles,
  visibleMark,
  walls,
  weatherKinds,
  weatherLimit,
  type Asset,
  type Board,
  type Catalog,
  type Grid,
  type Mark,
  type Piece,
  type Point,
  type Scene,
  type TokenDefaults,
  type Weather,
} from '../src/model.ts'
import { sight } from './sight.ts'
import { decodeHeights, encodeHeights, materials, terrainBudget, terrainGrid } from '../src/terrain.ts'
import { maxGeometry } from '../src/geometry.ts'
import { detectGaps, repairedMarks } from '../src/wallRepair.ts'
import { groupDelta, inLayer, joinedWalls, transformedPoints, type LayerChange } from '../src/layerSelection.ts'
import { doorMidpoint, pathBlocked, waypointsBlocked } from '../src/collision.ts'

export function requireThat(ok: unknown, code = 'INVALID_PARAMS', message = '参数无效'): asserts ok {
  if (!ok) throw Object.assign(new Error(message), { code })
}
export const allow = (ok: unknown) => requireThat(ok, 'PERMISSION_DENIED', '没有操作权限')
export const fresh = (ok: unknown) => requireThat(ok, 'REVISION_CONFLICT', '对象已变更，请重新操作')
export const uid = () => `v${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`
export const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value))
const num = (n: unknown, lo: number, hi: number) => {
  requireThat(typeof n === 'number' && Number.isFinite(n) && n >= lo && n <= hi)
  return n
}
const text = (v: unknown, max = 64) => {
  requireThat(typeof v === 'string' && v.length <= max)
  return v.trim()
}
const color = (v: string) => {
  requireThat(typeof v === 'string' && /^#[a-f\d]{6}$/i.test(v))
  return v
}
const one = (v: string, list: string[]) => {
  requireThat(list.includes(v))
  return v
}
const point = (p: Point, b: Board) => ({ x: num(p?.x, 0, b.width), y: num(p?.y, 0, b.height) })
export function grid(g: Grid): Grid {
  one(g.type, ['square', 'none', 'hexVertical', 'hexHorizontal'])
  one(g.metric, ['chebyshev', 'alternating', 'manhattan', 'euclidean'])
  return {
    size: num(g.size, 8, 1024),
    moveSpeed: g.moveSpeed === undefined ? defaultMoveSpeed : num(g.moveSpeed, 1, 20),
    x: num(g.x, -16384, 16384),
    y: num(g.y, -16384, 16384),
    type: g.type,
    color: color(g.color),
    opacity: num(g.opacity, 0, 1),
    unit: text(g.unit, 12),
    distance: num(g.distance, 0.01, 10000),
    snap: !!g.snap,
    metric: g.metric,
  }
}
// The noise seed only changes on request, so other edits never reshape the fog under the players.
// The GM's proposed seed is accepted then, so the saved fog matches the one they previewed.
function weather(w: any, previous: Weather | undefined, reseed: boolean): Weather {
  requireThat(w && typeof w === 'object' && Array.isArray(w.layers) && w.layers.length <= weatherLimit)
  const kinds = new Set<string>()
  const layers = w.layers.map((l: any) => {
    one(l?.kind, [...weatherKinds])
    requireThat(!kinds.has(l.kind))
    kinds.add(l.kind)
    return {
      kind: l.kind,
      intensity: num(l.intensity, 0, 1),
      density: num(l.density, 0.25, 2),
      size: num(l.size, 0.5, 2),
      speed: num(l.speed, 0.25, 2),
      opacity: num(l.opacity, 0, 1),
      color: color(l.color),
      detail: num(l.detail, 0, 1),
      variant: !!l.variant,
    }
  })
  return {
    on: !!w.on,
    layers,
    wind: { angle: num(w.wind?.angle, 0, 360) % 360, speed: num(w.wind?.speed, 0, 1) },
    tint: { color: color(w.tint?.color), alpha: num(w.tint?.alpha, 0, 0.6) },
    transition: num(w.transition, 0, 10),
    hideUnexplored: !!w.hideUnexplored,
    seed: !reseed && previous?.seed
      ? previous.seed
      : Number.isInteger(w.seed) && w.seed > 0 && w.seed < 0x80000000
        ? w.seed
        : 1 + Math.floor(Math.random() * 0x7ffffffe),
  }
}
const attachmentUrlPattern = /^https?:\/\/[^/?#@\s]+\/(?:[^?#\s]+\/)?api\/v1\/attachment\/[A-Za-z0-9_-]+$/
export function attachmentUrl(value: unknown) {
  const url = text(value, 1024)
  requireThat(attachmentUrlPattern.test(url))
  return url
}
export function asset(input: any, owner: string): Asset {
  const name = text(input.name)
  const url = attachmentUrl(input.url)
  requireThat(name)
  return { name, url, owner, id: uid(), folder: text(input.folder || '未分类') }
}
// A copy keeps the picture: an upload by URL, a built-in by `source`, as its new id finds no file.
export function copyOf<T extends Asset>(base: T, owner: string, name: string, folder: string): T {
  const copy: T = { ...clone(base), id: uid(), owner, name, folder }
  delete copy.importKey
  const source = base.url ? '' : base.source || base.id
  if (source) copy.source = source
  else delete copy.source
  return copy
}
export function copyName(list: Asset[], name: string) {
  const stem = `${name.slice(0, 56)} 副本`
  let next = stem
  for (let n = 2; list.some((a) => a.name === next); n++) next = `${stem} ${n}`
  return next
}
export function newBoard(input: any, owner: string, base?: Board): Board {
  const item = base
    ? copyOf(base, owner, text(input.name), text(input.folder || '我的地图'))
    : asset(input, owner)
  requireThat(item.name)
  const thumbUrl = !base && input.thumbUrl !== undefined && input.thumbUrl !== '' ? attachmentUrl(input.thumbUrl) : undefined
  return {
    ...item,
    ...(thumbUrl ? { thumbUrl } : {}),
    width: base?.width ?? num(input.width, 64, 16384),
    height: base?.height ?? num(input.height, 64, 16384),
    grid: grid(input.grid ?? base?.grid),
  }
}
export function changePiece(p: Piece, patch: any, gm: boolean, board: Board) {
  const q = { ...p, ...changeAttributes(p, patch, gm), version: p.version + 1 }
  if ('x' in patch || 'y' in patch) Object.assign(q, point(patch, board))
  if ('name' in patch) q.name = text(patch.name)
  if ('identityId' in patch) {
    allow(gm)
    q.identityId = text(patch.identityId, 100)
    requireThat(q.identityId === patch.identityId)
  }
  if ('effects' in patch) {
    const keys = Object.keys(effects)
    requireThat(Array.isArray(patch.effects) && patch.effects.length <= keys.length)
    requireThat(patch.effects.every((k: string) => keys.includes(k)))
    q.effects = keys.filter((k) => patch.effects.includes(k)) as Piece['effects']
  }
  return q
}
export function changeAttributes(p: TokenDefaults, patch: any, gm: boolean) {
  const q = { ...p }
  for (const k of ['hidden', 'locked', 'shareVision'] as const)
    if (k in patch) {
      allow(gm)
      q[k] = !!patch[k]
    }
  if ('sight' in patch) {
    allow(gm)
    q.sight = num(patch.sight, 0, 100)
  }
  if ('angle' in patch) {
    allow(gm)
    q.angle = num(patch.angle, 1, 360)
  }
  if ('modifier' in patch) {
    allow(gm)
    q.modifier = num(patch.modifier, -999, 999)
  }
  if ('color' in patch) q.color = color(patch.color)
  if ('standee' in patch)
    q.standee = patch.standee === '' || patch.standee === 'token' ? patch.standee : attachmentUrl(patch.standee)
  if ('ring' in patch) {
    requireThat(Object.keys(ringStyles).includes(patch.ring))
    q.ring = patch.ring
  }
  if ('label' in patch) q.label = text(patch.label)
  if ('mark' in patch) q.mark = text(patch.mark, 16)
  if ('layer' in patch) q.layer = num(patch.layer, -999, 999)
  if ('elevation' in patch) q.elevation = +num(patch.elevation, -100, 100).toFixed(2)
  if ('size' in patch) q.size = num(patch.size, 0.25, 20)
  if ('rotation' in patch) q.rotation = num(patch.rotation, -360, 360)
  if ('tilt' in patch) q.tilt = num(patch.tilt, -maxTokenTilt, maxTokenTilt)
  if ('light' in patch) q.light = num(patch.light, 0, 100)
  if ('dim' in patch) q.dim = num(patch.dim, 0, 100)
  if ('lightColor' in patch) q.lightColor = color(patch.lightColor)
  if ('lit' in patch) q.lit = !!patch.lit
  if ('bars' in patch) {
    requireThat(Array.isArray(patch.bars) && patch.bars.length <= 6)
    q.bars = patch.bars.map((r: any) => ({
      name: text(r.name, 16),
      value: num(r.value, -999999, 999999),
      max: num(r.max, 1, 999999),
      color: color(r.color),
      private: gm && !!r.private,
    }))
    if (!gm) q.bars.push(...p.bars.filter((r) => r.private))
    requireThat(q.bars.length <= 6)
  }
  return q
}
const strokeDash = (value: string) => one(value, ['solid', 'dashed', 'dotted'])
function mark(input: Mark, board: Board, gm: boolean, previous?: Mark): Mark {
  const kind = one(input.kind, [...drawings, ...walls, ...fogs, 'light'])
  if (!drawings.includes(kind)) allow(gm)
  requireThat(Array.isArray(input.points) && input.points.length >= 2 && input.points.length <= 512)
  const points = input.points.map((p,i) => {
    const old = previous?.points[i]
    if (old && old.x===p?.x && old.y===p?.y) return {...old}
    return point(p,board)
  })
  const label = kind === 'text' || kind === 'note'
  if (label) requireThat(typeof input.text === 'string' && input.text.length <= 512 && input.text.trim())
  const template = ['cone', 'beam', 'ring'].includes(kind) || (input.template && ['circle', 'rect'].includes(kind))
  return {
    id: previous?.id || uid(),
    ...(kind === 'light' && previous?.beam ? { beam: previous.beam } : {}),
    kind,
    points,
    width: num(input.width, 1, 512),
    color: color(input.color),
    opacity: num(input.opacity ?? 1, 0.05, 1),
    blend: !!input.blend,
    // Area templates may carry a short caption such as a spell name.
    text: label ? input.text : template ? text(input.text ?? '', 32) : '',
    ...(label && input.fontSize != null ? { fontSize: num(input.fontSize, 6, 512) } : {}),
    ...(drawings.includes(kind) && input.rotation != null ? { rotation: num(input.rotation, -360, 360) } : {}),
    ...(template ? { template: true } : {}),
    ...(template && input.volume === false ? { volume: false } : {}),
    ...(template && input.elevation != null ? { elevation: +num(input.elevation, -100, 100).toFixed(2) } : {}),
    ...(template && ['rect', 'ring', 'beam'].includes(kind) && input.thickness != null
      ? { thickness: +num(input.thickness, 0.01, 100).toFixed(2) } : {}),
    dash: strokeDash(input.dash ?? 'solid'),
    fill: !!input.fill,
    open: !!input.open,
    version: (previous?.version || 0) + 1,
  }
}
function editLayer(scene: Scene, board: Board, input: any) {
  const layer = one(input.layer, ['wall', 'light'])
  const { items, change } = input
  requireThat(Array.isArray(items) && items.length && items.length <= maxGeometry)
  const byId = new Map(scene.marks.map(m => [m.id, m]))
  const selected = new Map<string, Mark>()
  for (const item of items) {
    const m = byId.get(item?.id)
    fresh(m && m.version === item.version)
    requireThat(m && !selected.has(m.id) && inLayer(m, layer))
    selected.set(m.id, m)
  }
  requireThat(change && typeof change === 'object')
  const light = layer === 'light'
  let patch: LayerChange
  if (change.remove === true) {
    scene.marks = scene.marks.filter(m => !selected.has(m.id))
    return
  } else if (change.move) {
    const x = num(change.move.x, -board.width, board.width)
    const y = num(change.move.y, -board.height, board.height)
    const move = groupDelta([...selected.values()], { x, y }, board)
    requireThat(move.x === x && move.y === y)
    patch = { move }
  } else if (change.joint) {
    requireThat(!light)
    const joint = point(change.joint, board)
    const linked = joinedWalls(scene.marks, joint)
    fresh(linked.length === selected.size && linked.every(m => selected.has(m.id)))
    patch = { joint, point: point(change.point, board) }
  } else if (change.endpoint !== undefined) {
    requireThat(!light && selected.size === 1 && [0, 1].includes(change.endpoint))
    patch = { endpoint: change.endpoint, point: point(change.point, board) }
  } else if (typeof change.open === 'boolean') patch = { open: change.open }
  else if (light && change.color) patch = { color: color(change.color) }
  else if (light && change.scale !== undefined) patch = { scale: num(change.scale, 0.01, 100) }
  else if (light) patch = { radius: num(change.radius, 0.01, 10000 * scene.grid.size) }
  else if (change.dash !== undefined) patch = { dash: strokeDash(change.dash) }
  else patch = { kind: one(change.kind, walls) }

  scene.marks = scene.marks.map(m => {
    if (!selected.has(m.id)) return m
    const points = transformedPoints(m, patch)
    if ('endpoint' in patch || 'joint' in patch)
      requireThat(points[0].x !== points[1].x || points[0].y !== points[1].y, 'INVALID_PARAMS', '墙段长度不能为零')
    if ('scale' in patch)
      requireThat(distance(points[0], points[1]) <= 10000 * scene.grid.size, 'INVALID_PARAMS', '光源半径不能超过 10000 格')
    const fields = points === m.points ? patch : { points }
    return { ...m, ...fields, version: m.version + 1 }
  })
}
export function manageBattle(scene: Scene, input: any) {
  const b = scene.battle
  const token = (id: string) => {
    const p = scene.pieces.find((p) => p.id === id)
    requireThat(p)
    return p
  }
  const order = () => b.ids.sort((a, c) => token(c).score - token(a).score)
  const bump = (id: string) => {
    const t = token(id)
    t.version++
    return t
  }
  switch (input.action) {
    case 'join':
      requireThat(Array.isArray(input.ids) && input.ids.length > 0)
      for (const id of input.ids) {
        token(id)
        if (!b.ids.includes(id)) b.ids.push(id)
      }
      break
    case 'remove': {
      const i = b.ids.indexOf(input.id)
      requireThat(i >= 0)
      b.ids.splice(i, 1)
      if (input.id === b.current) b.current = b.ids[i] || b.ids[0] || ''
      break
    }
    case 'sort':
      requireThat(
        Array.isArray(input.ids) &&
          input.ids.length === b.ids.length &&
          b.ids.every((id) => input.ids.includes(id)),
      )
      b.ids = input.ids
      break
    case 'set':
      requireThat(b.ids.includes(input.id))
      bump(input.id).score = num(input.score, -9999, 9999)
      order()
      break
    case 'roll': {
      const m = /^(\d{1,2})d(\d{1,4})([+-]\d{1,3})?$/i.exec(text(input.dice, 16))
      requireThat(m && +m[1] > 0 && +m[1] <= 20 && +m[2] > 0, 'INVALID_PARAMS', '骰式示例：1d20 或 2d6+3')
      b.dice = m[0]
      for (const id of b.ids) {
        const t = bump(id)
        t.score = t.modifier + Number(m[3] || 0)
        for (let i = 0; i < +m[1]; i++) t.score += 1 + Math.floor(Math.random() * Number(m[2]))
      }
      order()
      b.current = b.ids[0]
      b.round = 1
      break
    }
    case 'next':
    case 'prev': {
      requireThat(b.ids.length)
      const idx = b.ids.indexOf(b.current) + (input.action === 'next' ? 1 : -1)
      if (idx < 0 && b.round === 1) break
      if (idx < 0) b.round--
      if (idx === b.ids.length) b.round++
      b.current = b.ids[(idx + b.ids.length) % b.ids.length]
      break
    }
    case 'end':
      scene.battle = battle()
      return
    default:
      requireThat(false)
  }
  if (!b.ids.length) scene.battle = battle()
  else if (!b.ids.includes(b.current)) b.current = b.ids[0]
}

function numberedName(asset: Asset, pieces: Piece[], mode: string) {
  const used = new Set(pieces.filter(p => p.asset === asset.id).map(p => p.name))
  for (let n = 1; ; n++) {
    let suffix = ''
    if (mode === 'letter') {
      for (let i = n; i; i = Math.floor((i - 1) / 26)) suffix = String.fromCharCode(65 + (i - 1) % 26) + suffix
    } else suffix = String(n)
    const name = `${asset.name.slice(0, 63 - suffix.length)} ${suffix}`
    if (!used.has(name)) return name
  }
}
export function edit(
  scene: Scene,
  board: Board,
  catalog: Catalog,
  gm: boolean,
  input: any,
  busy: (id: string) => boolean,
  paths?: Map<string, Point[]>,
  priorView?: ReturnType<typeof sight>,
) {
  const { op } = input
  if (op === 'repairWalls') {
    allow(gm)
    const { keys, tees } = input
    requireThat(Array.isArray(keys) && keys.length > 0 && keys.length <= maxGeometry * 2 && typeof tees === 'boolean')
    const limit = num(input.limit, 0.1, 100)
    const selected = new Set(keys)
    const gaps = detectGaps(scene.marks, board, limit, tees).filter(g => selected.has(g.key))
    fresh(gaps.length === keys.length && selected.size === keys.length)
    const result = repairedMarks(scene.marks, gaps)
    requireThat(result, 'INVALID_PARAMS', '接缝修复相互冲突，请分次愈合')
    scene.marks = result
    return
  }
  if (op === 'batchMarks') {
    allow(gm)
    return editLayer(scene, board, input)
  }
  if (op === 'walls') {
    allow(gm)
    requireThat(Array.isArray(input.items) && input.items.length > 0 && input.items.length <= 350)
    requireThat(typeof input.replace === 'boolean')
    const added = input.items.map((item: any) => {
      requireThat(walls.includes(item?.kind) && typeof item.open === 'boolean')
      requireThat(Array.isArray(item.points) && item.points.length === 2)
      const [a, b] = item.points.map((p: Point) => point(p, board))
      requireThat(a.x !== b.x || a.y !== b.y)
      return mark({ kind: item.kind, points: [a, b], open: item.open, dash: item.dash, color: '#ff7373', width: 5 } as Mark, board, gm)
    })
    if (input.replace) scene.marks = scene.marks.filter(m => !walls.includes(m.kind))
    scene.marks.push(...added)
    return
  }
  const view = priorView ?? sight(scene, board)
  const editable = (id: string) => {
    const p = scene.pieces.find((t) => t.id === id)
    allow(p && (gm || (!p.locked && view.ids.has(id))))
    fresh(!busy(id))
    return p!
  }
  if (op === 'spawn') {
    // Several pieces placed together form one undo step.
    const many = Array.isArray(input.items)
    const items: any[] = many ? input.items : [input]
    requireThat(items.length > 0 && items.length <= 24)
    const numbering = one(input.numbering ?? 'off', ['off', 'number', 'letter'])
    const visible = gm ? scene.pieces : scene.pieces.filter(p => view.ids.has(p.id))
    const ids = items.map((item) => {
      const a = catalog.assets.find((a) => a.id === item?.asset)
      requireThat(a)
      const pos = point(item, board)
      allow(gm || view.visible(pos))
      const t = piece(uid(), a, pos, catalog.tokenFolders)
      if (!gm) {
        t.hidden = t.locked = t.shareVision = false
        t.modifier = 0
        t.bars = t.bars.filter(b => !b.private)
      }
      if (numbering !== 'off') t.name = numberedName(a, visible, numbering)
      if (!gm) visible.push(t)
      scene.pieces.push(t)
      return t.id
    })
    return many ? ids : ids[0]
  }
  if (op === 'toggleDoor') {
    allow(gm || scene.allowPlayerDoors === true)
    const m = scene.marks.find((x) => x.id === input.id)
    requireThat(m && m.kind === 'door', 'NOT_FOUND', '门不存在')
    if (!gm) allow(m.points.length >= 2 && view.onWall(m.points[0], m.points[1], doorMidpoint(m.points)))
    if (input.version !== undefined) fresh(m.version === input.version)
    m.open = !m.open
    m.version++
    return m.id
  }
  if (op === 'batch') {
    requireThat(Array.isArray(input.items) && input.items.length && input.items.length <= 150)
    const colliders = view.geometry.colliders
    const bypassWalls = gm && input.bypassWalls === true
    for (const item of input.items) {
      const p = editable(item.id)
      fresh(p.version === item.version)
      if (input.remove) {
        if (scene.battle.ids.includes(p.id)) {
          allow(gm)
          manageBattle(scene, { action: 'remove', id: p.id })
        }
        scene.pieces.splice(scene.pieces.indexOf(p), 1)
      } else if (input.copy) {
        const copy = {
          ...clone(p),
          id: uid(),
          name: p.name ? p.name.slice(0, 58) + ' 副本' : '',
          x: clamp(p.x + scene.grid.size, 0, board.width),
          version: 1,
        }
        delete copy.identityId
        if (!bypassWalls && colliders.length && pathBlocked(p, copy, colliders)) {
          copy.x = p.x
          copy.y = p.y
        }
        if (!gm) {
          copy.shareVision = false
          copy.modifier = 0
          copy.score = 0
          copy.bars = copy.bars.filter((b) => !b.private)
          allow(view.visible(copy))
        }
        scene.pieces.push(copy)
      } else {
        const next = changePiece(p, item.patch, gm, board)
        if ('x' in item.patch || 'y' in item.patch) {
          const path = item.path === undefined ? [] : item.path
          requireThat(Array.isArray(path) && path.length <= 128)
          const via = path.map((pt: Point) => point(pt, board))
          const skip = gm && item.bypassSegments !== undefined ? item.bypassSegments : []
          requireThat(Array.isArray(skip) && skip.length <= via.length + 1 &&
            skip.every(i => Number.isInteger(i) && i >= 0 && i <= via.length))
          if (!bypassWalls) requireThat(!waypointsBlocked([p, ...via, next], colliders, new Set(skip)),
            'BLOCKED_BY_WALL', '路径被墙体阻挡')
          const previous = paths?.get(p.id)
          paths?.set(p.id, previous ? [...previous, { x: p.x, y: p.y }, ...via] : via)
        }
        allow(gm || view.visible(next) || (p.shareVision && p.sight > 0))
        Object.assign(p, next)
      }
    }
    return
  }
  if (op === 'draw') {
    const i = scene.marks.findIndex((m) => m.id === input.id)
    const prev = scene.marks[i]
    if (input.id) {
      allow(prev && (gm || (!privileged(prev) && visibleMark(prev, view.visible))))
      fresh(prev.version === input.version)
    }
    if (input.remove) {
      requireThat(prev)
      scene.marks.splice(i, 1)
      return
    }
    const m = mark(input.mark, board, gm, prev)
    allow(gm || visibleMark(m, view.visible))
    if (prev) scene.marks[i] = m
    else scene.marks.push(m)
    return m.id
  }
  allow(gm)
  if (op === 'battle') manageBattle(scene, input)
  else if (op === 'terrain') {
    const prior = scene.terrain ?? terrainGrid(board, scene.grid)
    const t = input.terrain
    requireThat(t && typeof t.data === 'string' && t.data.length > 0 && t.data.length <= terrainBudget)
    fresh(t.version === prior.version && t.size === prior.size && t.x === prior.x && t.y === prior.y &&
      t.cols === prior.cols && t.rows === prior.rows)
    const cells = decodeHeights(t.data, prior.cols * prior.rows)
    requireThat(cells && Object.keys(materials).includes(t.material))
    const scale = t.patternScale === undefined ? prior.patternScale ?? 100 : t.patternScale
    requireThat(Number.isInteger(scale) && scale >= 50 && scale <= 200)
    scene.terrain = { ...prior, data: encodeHeights(cells), version: prior.version + 1,
      material: t.material, color: color(t.color), patternScale: scale }
  }
  else if (op === 'backdrop') {
    const bg = input.backdrop
    requireThat(bg && typeof bg === 'object')
    const version = scene.backdrop?.version ?? 0
    fresh(bg.version === version)
    const source = (value: string) => value === '' || Object.keys(backdropMaterials).includes(value)
      ? value : attachmentUrl(value)
    scene.backdrop = {
      far: source(bg.far), near: source(bg.near), nearOpacity: num(bg.nearOpacity, 0, 1), dim: num(bg.dim, 0, 1),
      parallax: num(bg.parallax, 0, 1), version: version + 1,
    }
  }
  else if (op === 'grid') scene.grid = grid(input.grid)
  else if (op === 'lighting') {
    // Older clients send both lighting fields without a master switch.
    if ('fogEnabled' in input) {
      requireThat(typeof input.fogEnabled === 'boolean')
      scene.fogEnabled = input.fogEnabled
    } else if ('dynamic' in input && 'dark' in input) scene.fogEnabled = true
    if ('dynamic' in input) scene.dynamic = !!input.dynamic
    if ('dark' in input) scene.dark = !!input.dark
  } else if (op === 'doorPolicy') {
    requireThat(typeof input.allowPlayerDoors === 'boolean')
    scene.allowPlayerDoors = input.allowPlayerDoors
  } else if (op === 'weather') scene.weather = weather(input.weather, scene.weather, !!input.reseed)
  else if (op === 'reset') scene.memory = ''
  else if (op === 'timer') scene.timer = input.ms === 0 ? 0 : Date.now() + num(input.ms, 1000, 86400000)
  else if (op === 'clearFog') scene.marks = scene.marks.filter((m) => !fogs.includes(m.kind))
  else requireThat(false)
}
