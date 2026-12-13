import {
  initialCatalog,
  initialScene,
  packMask,
  privileged,
  type Asset,
  type Board,
  type Catalog,
  type Scene,
  type Point,
  type Piece,
  type Mark,
} from '../src/model.ts'
import { allow, asset, clone, copyName, copyOf, edit, fresh, grid, newBoard, requireThat, uid } from './actions.ts'
import { explore, lightingFrame, sight } from './sight.ts'
import { notes } from './notes.ts'
import { assignFolder, destination, editFolder, editTemplate, migrateFolders, publicTemplate } from './templates.ts'
import type { ChannelAppBackendContext, SealChatBackendApi } from '@sealchat/channel-app-sdk'

type Doc<T> = { value: T; revision: number; key: string }
declare const sealchat: SealChatBackendApi
const db = sealchat.storage
const read = async <T>(key: string, value: T) => (await db.get<T>(key)) ?? { key, revision: 0, value }
const save = <T>(doc: Doc<T>) => db.set(doc.key, doc.value, { ifRevision: doc.revision })
function saveCatalog(doc: Doc<Catalog>) {
  const c = doc.value
  requireThat(JSON.stringify(c).replace(/[^\x00-\x7f]/g, 'xxx').length < 65000, 'LIBRARY_FULL', '素材库已满，请精简模板或素材')
  return save(doc)
}
const refresh = () => sealchat.events.publishChannel('vtt.changed', {})
type Stored = { assets: string[]; data?: Scene; parts?: string[] }
async function load(doc: Doc<Stored>, board: Board): Promise<Scene> {
  if (!doc.value.parts) return doc.value.data || initialScene(board)
  let data = ''
  for (const key of doc.value.parts) {
    const part = await db.get<string>(key)
    requireThat(part, 'REVISION_CONFLICT', '场景已更新，请刷新')
    data += part.value
  }
  return JSON.parse(data)
}
// Large scenes are written copy-on-write. The index CAS is the commit point.
async function store(doc: Doc<Stored>, scene: Scene) {
  const data = JSON.stringify(scene)
  const bytes = data.replace(/[^\x00-\x7f]/g, 'xxx').length
  requireThat(bytes < 88000, 'SCENE_FULL', '场景已满，请精简绘制或棋子')
  const previous = doc.value.parts || []
  const assets = Array.from(new Set(scene.pieces.map((t) => t.asset)))
  const parts: string[] = []
  try {
    if (bytes > 58000) {
      const id = uid()
      for (let n = 0; n < data.length; n += 15000) {
        const key = `part:${id}:${n}`
        await db.set(key, data.slice(n, n + 15000))
        parts.push(key)
      }
    }
    doc.value = parts.length ? { assets, parts } : { assets, data: scene }
    const res = await save(doc)
    for (const key of previous) await db.delete(key).catch(() => null)
    return res.revision
  } catch (e) {
    for (const key of parts) await db.delete(key).catch(() => null)
    throw e
  }
}

type Lease = { user: string; until: number; gesture?: string; pose?: Point; revision?: number; at?: number }
type Change = { id: string; before?: Piece | Mark; after?: Piece | Mark }
type History = { changes: Change[]; key: 'marks' | 'pieces' }
type Snapshot = {
  revision: number
  scene: Scene
  projected: ReturnType<typeof explore>
  tracking?: { at: number; key: string; lighting: string; edges: string; visible: (p: Point) => boolean }
}
type Room = {
  leases: Map<string, Lease>
  history: Map<string, { undo: History[]; redo: History[] }>
  last: number
  current?: Snapshot
  previous?: Snapshot
}
// Always diff two projections of the same audience, not the private scene.
function diff(old: Scene, next: Scene) {
  const delta = <T extends { id: string; version: number }>(a: T[], b: T[]) => {
    const index = new Map(a.map((t) => [t.id, t.version]))
    return { ids: b.map((t) => t.id), changed: b.filter((t) => index.get(t.id) !== t.version) }
  }
  return { ...next, memory: '', pieces: delta(old.pieces, next.pieces), marks: delta(old.marks, next.marks) }
}
const rooms = new Map<string, Room>()
const activeBoards = new Map<string, { board: Board; revision: number }>()
function roomFor(key: string) {
  const now = Date.now()
  for (const [k, r] of rooms) if (r.last < now - 1800000) rooms.delete(k)
  for (const [channel, active] of activeBoards)
    if (!rooms.has(`scene:${channel}:${active.board.id}`)) activeBoards.delete(channel)
  if (!rooms.has(key))
    rooms.set(key, { leases: new Map(), history: new Map(), last: now })
  const r = rooms.get(key)!
  r.last = now
  for (const [k, v] of r.leases) if (v.until <= now) r.leases.delete(k)
  return r
}
function changes(old: Scene, scene: Scene, key: History['key']): History {
  const before = new Map<string, Mark | Piece>(),
    after = new Map<string, Mark | Piece>()
  for (const p of old[key]) before.set(p.id, p)
  for (const p of scene[key]) after.set(p.id, p)
  const ids = Array.from(new Set([...before.keys(), ...after.keys()]))
  return {
    key,
    changes: ids
      .filter((id) => before.get(id)?.version !== after.get(id)?.version)
      .map((id) => ({ id, before: before.get(id), after: after.get(id) })),
  }
}
function restore(
  scene: Scene,
  h: History,
  undo: boolean,
  gm: boolean,
  board: Board,
  busy: (id: string) => boolean,
) {
  requireThat(h, 'REVISION_CONFLICT', '暂无可撤销的编辑')
  const list: (Piece | Mark)[] = scene[h.key]
  const view = sight(scene, board)
  for (const c of h.changes) {
    const existing = list.find((p) => p.id === c.id)
    const expected = undo ? c.after : c.before
    const replacement = undo ? c.before : c.after
    fresh(!busy(c.id) && JSON.stringify(existing) === JSON.stringify(expected))
    for (const obj of [existing, replacement]) {
      if (!obj || gm) continue
      if ('points' in obj) allow(!privileged(obj) && obj.points.every(view.visible))
      else allow(!obj.hidden && !obj.locked && view.visible(obj))
    }
    if (!replacement) fresh(!scene.battle.ids.includes(c.id))
    if (existing && replacement) list[list.indexOf(existing)] = clone(replacement)
    else if (existing) list.splice(list.indexOf(existing), 1)
    else if (replacement) list.push(clone(replacement))
  }
}
async function dropScene(channel: string, id: string) {
  const key = `scene:${channel}:${id}`
  const doc = await db.get<Stored>(key)
  if (doc) await db.delete(key)
  for (const k of doc?.value.parts || []) await db.delete(k)
  rooms.delete(key)
  if (activeBoards.get(channel)?.board.id === id) activeBoards.delete(channel)
}
const label = (v: unknown, max: number) => {
  requireThat(typeof v === 'string' && v.trim() && v.length <= max, 'INVALID_PARAMS', '名称无效')
  return v.trim()
}
type Skip = { id: string; code: string }
// Batch library edits commit with one catalog write. Items the actor may not touch are
// skipped and reported, so one shared or built-in entry does not block the rest.
async function manage(
  catalogDoc: Doc<Catalog>,
  input: any,
  { user, channel, libraryManager }: { user: string; channel: string; libraryManager: boolean },
) {
  const catalog = catalogDoc.value
  const library = input.library
  requireThat(library === 'maps' || library === 'assets')
  const isMap = library === 'maps'
  if (isMap) allow(libraryManager)
  const list: Asset[] = isMap ? catalog.maps : catalog.assets
  const mine = (a: Asset) => libraryManager || a.owner === user
  catalog.folders ??= { maps: [], assets: [] }
  const folders = catalog.folders[library as 'maps' | 'assets']
  const done: string[] = [],
    created: string[] = [],
    skipped: Skip[] = [],
    removed: string[] = []
  if (input.op === 'renameFolder') {
    const from = label(input.from, 32),
      to = label(input.to, 32)
    const inside = list.filter((a) => a.folder === from)
    requireThat(folders.includes(from) || inside.length, 'NOT_FOUND', '文件夹不存在')
    requireThat(!folders.includes(to) && !list.some((a) => a.folder === to), 'INVALID_PARAMS', '文件夹已存在')
    allow(inside.every(mine))
    for (const a of inside) a.folder = to
    catalog.folders[library as 'maps' | 'assets'] = folders.map((f) => (f === from ? to : f))
  } else if (input.op === 'deleteFolder') {
    const name = label(input.name, 32)
    requireThat(!list.some((a) => a.folder === name), 'NOT_EMPTY', '文件夹不为空')
    requireThat(folders.includes(name), 'NOT_FOUND', '文件夹不存在')
    catalog.folders[library as 'maps' | 'assets'] = folders.filter((f) => f !== name)
  } else {
    const ids = input.ids
    requireThat(
      Array.isArray(ids) && ids.length > 0 && ids.length <= 200 &&
        ids.every((id) => typeof id === 'string') && new Set(ids).size === ids.length,
    )
    const targets: Asset[] = []
    for (const id of ids as string[]) {
      const a = list.find((x) => x.id === id)
      if (a) targets.push(a)
      else skipped.push({ id, code: 'NOT_FOUND' })
    }
    const each = (fn: (a: Asset) => void) => {
      for (const a of targets) {
        if (!mine(a)) skipped.push({ id: a.id, code: 'PERMISSION_DENIED' })
        else {
          fn(a)
          done.push(a.id)
        }
      }
    }
    switch (input.action) {
      case 'copy':
        for (const a of targets) {
          const folder = a.owner ? a.folder : isMap ? '我的地图' : '我的上传'
          const copy = copyOf(libraryManager ? a : publicTemplate(a), user, copyName(list, a.name), folder)
          if (!isMap && !a.owner) assignFolder(copy, destination(migrateFolders(catalog), undefined, folder, user))
          list.splice(list.indexOf(a) + 1, 0, copy)
          done.push(a.id)
          created.push(copy.id)
        }
        break
      case 'move': {
        if (!isMap) {
          const target = destination(migrateFolders(catalog), input.folderId, input.folder, user)
          each(a => assignFolder(a, target))
          break
        }
        const folder = label(input.folder, 32)
        if (!folders.includes(folder) && !list.some((a) => a.folder === folder))
          requireThat(folders.length < 100, 'INVALID_PARAMS', '文件夹数量已达上限')
        each((a) => (a.folder = folder))
        break
      }
      case 'rename': {
        const names = input.names
        requireThat(names && typeof names === 'object')
        each((a) => (a.name = label(names[a.id], 64)))
        break
      }
      case 'grid': {
        requireThat(isMap && input.grid && typeof input.grid === 'object')
        const patch: any = {}
        for (const k of ['type', 'size', 'distance', 'unit', 'metric', 'snap'])
          if (input.grid[k] !== undefined) patch[k] = input.grid[k]
        each((a) => {
          const b = a as Board
          b.grid = grid({ ...b.grid, ...patch })
        })
        break
      }
      case 'delete': {
        const { items } = await db.list({ prefix: 'scene:', limit: 256 })
        for (const a of targets) {
          const used = isMap
            ? items.some((d) => d.key.endsWith(':' + a.id) && d.key !== `scene:${channel}:${a.id}`)
            : items.some((d) => (d.value as Stored).assets?.includes(a.id))
          const code = !a.owner ? 'BUILTIN' : !mine(a) ? 'PERMISSION_DENIED' : used ? 'IN_USE' : ''
          if (code) skipped.push({ id: a.id, code })
          else {
            list.splice(list.indexOf(a), 1)
            done.push(a.id)
            removed.push(a.id)
          }
        }
        break
      }
      default:
        requireThat(false)
    }
  }
  if (done.length || input.op !== 'library') {
    await saveCatalog(catalogDoc)
    if (isMap) for (const id of removed) await dropScene(channel, id)
    await sealchat.events.publish('vtt.changed', {})
  }
  return { done, created, skipped }
}
async function rpc(ctx: ChannelAppBackendContext, input: any) {
  const actor = ctx.executionUser
  requireThat(actor?.id && ctx.channelId, 'USER_CONTEXT_REQUIRED', '需要频道会话')
  requireThat(
    typeof actor.canManageWorld === 'boolean' && typeof actor.canManageChannel === 'boolean' &&
      typeof actor.canSendMessage === 'boolean' && typeof sealchat.events.publishChannel === 'function',
    'CONFIG_REQUIRED', '请检查服务器版本及后端 permissions.read 授权',
  )
  const user = actor.id
  const gm = actor.canManageWorld || actor.canManageChannel
  const libraryManager = actor.canManageWorld || (ctx.instance.scope === 'channel' && gm)
  const op = input?.op
  const canEdit = gm || actor.canSendMessage
  if (op !== 'read') allow(canEdit)
  const channel = ctx.channelId
  const catalogDoc = await read<Catalog>('library', initialCatalog())
  const catalog = catalogDoc.value
  const tree = migrateFolders(catalog)
  const active = await read(`active:${channel}`, 'Grass')
  const board = catalog.maps.find((b) => b.id === active.value) || catalog.maps[0]
  if (op === 'favorite' || op === 'read') {
    const doc = await read<string[]>(`fav:${user}`, [])
    if (op === 'favorite') {
      // `{ id }` toggles one asset; `{ ids, value }` sets many at once.
      if (Array.isArray(input.ids)) {
        requireThat(input.ids.length > 0 && input.ids.length <= 200 && typeof input.value === 'boolean')
        const ids = new Set<string>(input.ids.filter((id: unknown) => catalog.assets.some((a) => a.id === id)))
        doc.value = input.value
          ? [...doc.value, ...Array.from(ids).filter((id) => !doc.value.includes(id))]
          : doc.value.filter((id) => !ids.has(id))
      } else {
        requireThat(catalog.assets.some((a) => a.id === input.id))
        doc.value = doc.value.includes(input.id)
          ? doc.value.filter((id) => id !== input.id)
          : [...doc.value, input.id]
      }
      await save(doc)
      return { favorites: doc.value }
    }
    input.favorites = doc.value
  }
  if (op === 'tokenPreset' || (input.library === 'assets' &&
    ['createFolder', 'renameFolder', 'deleteFolder', 'moveFolder', 'copyFolder'].includes(op))) {
    if (op === 'tokenPreset') fresh(input.catalogRevision === catalogDoc.revision)
    const id = op === 'tokenPreset'
      ? editTemplate(catalog, input, user, libraryManager)
      : editFolder(catalog, input, user, libraryManager)
    await saveCatalog(catalogDoc)
    await sealchat.events.publish('vtt.changed', {})
    return { id }
  }
  if (op === 'library' || op === 'renameFolder' || op === 'deleteFolder')
    return manage(catalogDoc, input, { user, channel, libraryManager })
  if (
    op === 'asset' ||
    op === 'map' ||
    op === 'deleteAsset' ||
    op === 'deleteMap' ||
    op === 'rename' ||
    op === 'createFolder' ||
    op === 'folder' ||
    op === 'template'
  ) {
    const isMap = ['map', 'deleteMap', 'rename', 'template'].includes(op) ||
      ((op === 'folder' || op === 'createFolder') && input.library === 'maps')
    if (isMap) allow(libraryManager)
    const list: Asset[] = isMap ? catalog.maps : catalog.assets
    const target = list.find((a) => a.id === input.id)
    let id = input.id
    if (op === 'createFolder') {
      requireThat(input.library === 'maps' || input.library === 'assets')
      requireThat(typeof input.name === 'string' && input.name.trim() && input.name.length <= 32)
      const name = input.name.trim()
      catalog.folders ??= { maps: [], assets: [] }
      const folders = catalog.folders[isMap ? 'maps' : 'assets']
      requireThat(!folders.includes(name) && !list.some((a) => a.folder === name), 'INVALID_PARAMS', '文件夹已存在')
      requireThat(folders.length < 100, 'INVALID_PARAMS', '文件夹数量已达上限')
      folders.push(name)
    } else if (op === 'asset' || op === 'map') {
      const a =
        op === 'map'
          ? newBoard(
              input,
              user,
              catalog.maps.find((b) => b.id === input.base),
            )
          : asset(input, user)
      if (!isMap) assignFolder(a, destination(tree, input.folderId, a.folder, user))
      list.push(a)
      id = a.id
    } else {
      requireThat(target)
      allow(libraryManager || target.owner === user)
      if (op === 'template') {
        fresh(board.id === target.id)
        const scene = await load(await read<Stored>(`scene:${channel}:${board.id}`, { assets: [] }), board)
        board.grid = scene.grid
      } else if (op === 'rename' || op === 'folder') {
        requireThat(typeof input.name === 'string' && input.name.trim() && input.name.length <= 48)
        if (op === 'rename') target.name = input.name.trim()
        else if (isMap) target.folder = input.name.trim()
        else assignFolder(target, destination(tree, input.folderId, input.name, user))
      } else {
        allow(target.owner)
        const { items } = await db.list({ prefix: 'scene:', limit: 256 })
        if (isMap) {
          const others = items.filter((d) => d.key.endsWith(':' + id) && d.key !== `scene:${channel}:${id}`)
          requireThat(!others.length, 'IN_USE', '其他频道正在使用该地图')
        } else requireThat(!items.some((d) => (d.value as Stored).assets.includes(id)), 'IN_USE', '已有场景使用该素材')
        list.splice(list.indexOf(target), 1)
      }
    }
    await saveCatalog(catalogDoc)
    if (op === 'deleteMap') await dropScene(channel, id)
    await sealchat.events.publish('vtt.changed', {})
    return { id }
  }
  if (op === 'switch') {
    allow(gm)
    const chosen = catalog.maps.find((b) => b.id === input.id)
    requireThat(chosen)
    const target = await read<Stored>(`scene:${channel}:${chosen.id}`, { assets: [] })
    if (!target.revision) await store(target, initialScene(chosen))
    active.value = chosen.id
    const saved = await save(active)
    rooms.get(`scene:${channel}:${board.id}`)?.leases.clear()
    roomFor(`scene:${channel}:${chosen.id}`)
    activeBoards.set(channel, { board: chosen, revision: saved.revision })
    await refresh()
    return { id: chosen.id }
  }
  if (op !== 'read') fresh(input.board === board.id)
  if (op === 'spawn' && input.catalogRevision !== undefined) fresh(input.catalogRevision === catalogDoc.revision)
  const key = `scene:${channel}:${board.id}`
  const doc = await read<Stored>(key, { assets: [] })
  if (op === 'walls' && input.replace) fresh(input.revision === doc.revision)
  const room = roomFor(key)
  if ((activeBoards.get(channel)?.revision ?? -1) <= active.revision)
    activeBoards.set(channel, { board, revision: active.revision })
  if (!room.current || room.current.revision !== doc.revision) {
    const raw = await load(doc, board)
    // Before the split, every positive range was a party vision source.
    for (const p of raw.pieces) p.shareVision ??= p.sight > 0
    room.current = { revision: doc.revision, scene: raw, projected: explore(raw, board, false) }
    room.previous = undefined
  }
  const snapshot = room.current
  if (!room.history.has(user)) room.history.set(user, { undo: [], redo: [] })
  const history = room.history.get(user)!
  const busy = (id: string) => room.leases.has(id) && room.leases.get(id)?.user !== user
  if (op === 'read') {
    const full = gm && !input.preview
    const { mask, edges, player } = snapshot.projected
    const base = {
      uid: user,
      gm,
      libraryManager,
      canEdit,
      preview: gm && !!input.preview,
      board,
      favorites: input.favorites,
      revision: doc.revision,
      catalogRevision: catalogDoc.revision,
      undo: !!history.undo.length,
      redo: !!history.redo.length,
    }
    const scene = full ? { ...snapshot.scene, memory: '' } : player
    if (input.board === board.id && input.catalogRevision === catalogDoc.revision && full === input.full &&
      libraryManager === !!input.libraryManager) {
      if (input.revision === doc.revision) return { ...base, unchanged: true }
      if (room.previous && room.previous.revision === input.revision) {
        const prev = room.previous
        return {
          ...base,
          mask: mask === prev.projected.mask ? undefined : mask,
          edges: edges === prev.projected.edges ? undefined : edges,
          delta: diff(full ? prev.scene : prev.projected.player, scene),
        }
      }
    }
    return { ...base, scene, mask, edges, catalog: {
      assets: full && libraryManager ? catalog.assets : catalog.assets.map(publicTemplate),
      tokenFolders: full && libraryManager ? tree : tree.map(publicTemplate),
      maps: full ? catalog.maps : [],
      folders: { assets: catalog.folders?.assets || [], maps: full ? catalog.folders?.maps || [] : [] },
    } }
  }
  if (op === 'lock' || op === 'release' || (op === 'batch' && input.gesture !== undefined)) {
    requireThat(Array.isArray(input.items) && input.items.length > 0 && input.items.length <= 150)
    requireThat(input.gesture === undefined ||
      (typeof input.gesture === 'string' && input.gesture.length > 0 && input.gesture.length <= 64))
    const view = snapshot.projected.view
    for (const item of input.items) {
      const t = snapshot.scene.pieces.find(p => p.id === item?.id)
      allow(t && (gm || (!t.locked && view.ids.has(t.id))))
      fresh(!busy(item.id))
      const lease = room.leases.get(item.id)
      if (op !== 'lock') fresh(lease?.user === user && lease?.gesture === input.gesture)
    }
    if (op === 'lock') {
      const until = Date.now() + 5000
      for (const { id } of input.items) room.leases.set(id, { user, until, gesture: input.gesture })
      return { ok: true }
    }
    if (op === 'release') {
      for (const { id } of input.items) room.leases.delete(id)
      snapshot.tracking = undefined
      const visible = input.items.some((item: Piece) => view.ids.has(item.id))
      await sealchat.realtime.broadcast('vtt', { board: board.id, revision: doc.revision, user, moving: [] },
        { audience: visible ? 'channel' : 'managers' })
      return { ok: true }
    }
  }
  const old = snapshot.scene
  const scene = clone(old)
  const undo = op === 'undo'
  const from = undo ? history.undo : history.redo
  let id: string | string[] | undefined
  if (undo || op === 'redo') restore(scene, from[from.length - 1], undo, gm, board, busy)
  else id = edit(scene, board, catalog, gm, input, busy)
  requireThat(scene.pieces.length <= 150 && scene.marks.length <= 350, 'SCENE_FULL', '场景对象过多')
  const projected = explore(scene, board, true)
  const revision = await store(doc, scene)
  room.previous = snapshot
  room.current = { revision, scene, projected }
  if (undo || op === 'redo') (undo ? history.redo : history.undo).push(from.pop()!)
  else if (['spawn', 'batch', 'draw', 'walls'].includes(op)) {
    const delta = changes(old, scene, op === 'draw' || op === 'walls' ? 'marks' : 'pieces')
    history.undo.push(delta)
    if (history.undo.length > 32) history.undo.shift()
    history.redo = []
  }
  if (op === 'batch') for (const item of input.items) {
    const lease = room.leases.get(item.id)
    if (lease?.user === user && lease?.gesture === input.gesture) room.leases.delete(item.id)
  }
  await refresh()
  return { id, revision }
}
sealchat.rpc.handle('vtt', rpc)
sealchat.rpc.handle('notes', notes)

// Frames never load a scene. A cold worker must be primed by a reliable read.
async function handleFrame(ctx: ChannelAppBackendContext, input: any) {
  const actor = ctx.executionUser
  if (!ctx.channelId || !actor || !input) return
  const gm = actor.canManageWorld || actor.canManageChannel
  allow(gm || actor.canSendMessage)
  const board = activeBoards.get(ctx.channelId)?.board
  if (!board || input.board !== board.id) return
  const room = rooms.get(`scene:${ctx.channelId}:${board.id}`)
  if (!room?.current || room.current.revision !== input.revision) return
  const snapshot = room.current
  const { scene, projected: { view }, revision } = snapshot
  const user = actor.id, now = Date.now()
  room.last = now
  const valid = (p: Point) => Number.isFinite(p?.x) && Number.isFinite(p?.y) &&
    p.x >= 0 && p.x <= board.width && p.y >= 0 && p.y <= board.height
  const base = { user, board: board.id, revision }
  if (input.op === 'drag') {
    requireThat(Array.isArray(input.items) && input.items.length > 0 && input.items.length <= 150)
    const moving = []
    for (const item of input.items) {
      const lease = room.leases.get(item?.id)
      const token = scene.pieces.find(t => t.id === item?.id)
      if (!lease || lease.user !== user || lease.until <= now || lease.gesture !== input.gesture ||
          !token || !valid(item) || (!gm && (token.locked || !view.ids.has(token.id)))) return
      const size = item.size
      if (size !== undefined && (!Number.isFinite(size) || size < 0.25 || size > 20)) return
      moving.push({ id: token.id, point: { x: item.x, y: item.y, ...(size !== undefined ? { size } : {}) } })
    }
    for (const item of moving) {
      const lease = room.leases.get(item.id)!
      lease.until = now + 5000
    }
    const tracking = scene.dynamic && scene.fogEnabled !== false
    let source = false
    if (tracking) for (const { id, point } of moving) {
      const p = scene.pieces.find(t => t.id === id)!
      if (!view.ids.has(id) || !((p.shareVision && p.sight) || (scene.dark && p.lit && (p.light || p.dim)))) continue
      if (!gm && !p.shareVision && !view.visible(point)) continue
      Object.assign(room.leases.get(id)!, { pose: point, revision, at: now })
      source = true
    }
    if (source && now - (snapshot.tracking?.at || 0) >= 80) {
      const poses = new Map<string, Point>()
      for (const [id, lease] of room.leases)
        if (lease.pose && lease.revision === revision && now - lease.at! < 1200) poses.set(id, lease.pose)
      const key = JSON.stringify(Array.from(poses))
      if (snapshot.tracking?.key !== key) {
        const frame = lightingFrame(scene, board, { mask: snapshot.projected.mask, poses })
        snapshot.tracking = { at: now, key, lighting: packMask(frame.mask), edges: frame.edges, visible: frame.view.visible }
      }
      snapshot.tracking.at = now
      const { lighting, edges } = snapshot.tracking
      await sealchat.realtime.broadcast('vtt', { ...base, lighting, edges })
    }
    const canSee = snapshot.tracking && now - snapshot.tracking.at < 1200 ? snapshot.tracking.visible : view.visible
    const visible = moving.filter(m => view.ids.has(m.id) && canSee(m.point))
    if (visible.length) await sealchat.realtime.broadcast('vtt', { ...base, moving: visible })
    if (visible.length !== moving.length)
      await sealchat.realtime.broadcast('vtt', { ...base, moving }, { audience: 'managers' })
    return
  }
  const { kind, x, y, zoom } = input
  requireThat(input.op === 'signal' && ['focus', 'ping', 'laser', 'cursor', 'sketch', 'thunder'].includes(kind) && valid(input))
  if (kind === 'focus') allow(gm && Number.isFinite(zoom) && zoom >= 0.01 && zoom <= 10)
  if (kind === 'sketch') requireThat(Array.isArray(input.points) && input.points.length <= 100 && input.points.every(valid))
  // Thunder carries only a seed, so every client draws the same bolt. It reveals nothing about the map.
  if (kind === 'thunder') {
    allow(gm)
    requireThat(Number.isInteger(input.seed) && input.seed > 0 && input.seed < 0x80000000)
  }
  const points = kind === 'sketch' ? input.points.map(({ x, y }: Point) => ({ x, y })) : undefined
  const signal = { kind, x, y, user, points, nonce: uid(), zoom: kind === 'focus' ? zoom : undefined,
    seed: kind === 'thunder' ? input.seed : undefined }
  const visible = kind === 'focus' || kind === 'thunder' || (view.visible(signal) && (!points || points.every(view.visible)))
  await sealchat.realtime.broadcast('vtt', { ...base, signal }, { audience: visible ? 'channel' : 'managers' })
}
sealchat.realtime.handle('vtt', handleFrame)
// Older embed bridges can invoke RPC but do not route realtime.send.
sealchat.rpc.handle('vtt.frame', handleFrame)
