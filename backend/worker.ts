import {
  initialCatalog,
  defaultChaseSpeed,
  maxChaseSpeed,
  initialScene,
  lightPatch,
  privileged,
  walls,
  type Asset,
  type Board,
  type Catalog,
  type Scene,
  type Point,
  type Piece,
  type Mark,
} from '../src/model.ts'
import { allow, asset, attachmentUrl, clone, copyName, copyOf, edit, fresh, grid, newBoard, requireThat, uid } from './actions.ts'
import { explore, lightingFrame, sight, trackingSight } from './sight.ts'
import { notes } from './notes.ts'
import { assignFolder, destination, editFolder, editTemplate, mapLibrary, migrateFolders, publicTemplate } from './templates.ts'
import { geometry, maxGeometry, packScene, unpackScene, type PackedScene } from '../src/geometry.ts'
import { resolveMove, waypointsBlocked } from '../src/collision.ts'
import { registerImports } from './imports.ts'
import type { ChannelAppBackendContext, SealChatBackendApi } from '@sealchat/channel-app-sdk'

type Doc<T> = { value: T; revision: number; key: string }
declare const sealchat: SealChatBackendApi
const db = sealchat.storage
const read = async <T>(key: string, value: T) => (await db.get<T>(key)) ?? { key, revision: 0, value }
const save = <T>(doc: Doc<T>) => db.set(doc.key, doc.value, { ifRevision: doc.revision })
const bytesOf = (s: string) => s.replace(/[^\x00-\x7f]/g, 'xxx').length
type Library = Doc<Catalog> & { parts?: string[] }
// Never send half a UTF-16 pair through the host's UTF-8 storage or RPC bridge.
function chunk(data: string, offset: number, length: number) {
  const end = offset + length
  return data.slice(offset, /[\ud800-\udbff]/.test(data.charAt(end - 1)) ? end - 1 : end)
}
async function splitParts(prefix: string, data: string, parts: string[]) {
  const id = uid()
  for (let i = 0; i < data.length;) {
    const key = `${prefix}:${id}:${i}`
    const part = chunk(data, i, 14000)
    await db.set(key, part)
    parts.push(key)
    i += part.length
  }
}
async function joinParts(keys:string[]) {
  let data = ''
  for (const key of keys) {
    const part = await db.get<string>(key)
    requireThat(part, 'REVISION_CONFLICT', '数据已更新，请刷新')
    data += part.value
  }
  return JSON.parse(data)
}
async function libraryDoc():Promise<Library> {
  const doc = await read<Catalog | {parts:string[]}>('library',initialCatalog())
  if ('parts' in doc.value) return {...doc,parts:doc.value.parts,value:await joinParts(doc.value.parts)}
  return {...doc,value:doc.value}
}
async function saveCatalog(doc: Library) {
  const data = JSON.stringify(doc.value)
  requireThat(bytesOf(data) < 420000, 'LIBRARY_FULL', '素材库已满，请精简模板或素材')
  const parts:string[] = []
  try {
    if (bytesOf(data) > 58000) await splitParts('lib', data, parts)
    await db.set(doc.key, parts.length ? {parts} : doc.value, {ifRevision:doc.revision})
  } catch(e) {
    for (const key of parts) await db.delete(key).catch(()=>null)
    throw e
  }
  for (const key of doc.parts || []) await db.delete(key).catch(()=>null)
}
const refresh = () => sealchat.events.publishChannel('vtt.changed', {})
type Stored = { assets: string[]; data?: PackedScene; parts?: string[]; initialized?: boolean }
async function unpack(doc: Doc<Stored>, board: Board): Promise<Scene> {
  const data = doc.value.parts ? await joinParts(doc.value.parts) : doc.value.data
  return data ? unpackScene(data) : initialScene(board)
}
// Before world templates, switching always wrote revision 1. Only an untouched
// import can supply geometry; never take play state from a different channel.
function legacyScene(doc: Doc<Stored>, id: string) {
  return doc.key.endsWith(':' + id) && doc.revision === 1 && !doc.value.initialized
}
async function load(doc: Doc<Stored>, board: Board): Promise<Scene> {
  const local = await unpack(doc, board)
  if (!board.owner || doc.value.initialized || local.marks.some(geometry)) return local
  const seed = await db.get<Stored>(`seed:${board.id}`)
  if (seed && !doc.revision) {
    const scene = await unpack(seed, board)
    scene.grid = { ...board.grid }
    return scene
  }
  if (!board.importKey) return local
  let source = seed
  if (!source) {
    const { items } = await db.list({ prefix: 'scene:', limit: 256 })
    source = (items as Doc<Stored>[]).find(d => d.key !== doc.key && legacyScene(d, board.id) &&
      (d.value.parts?.length || d.value.data?.marks.length)) || null
  }
  if (source) {
    const original = await unpack(source, board)
    local.marks.push(...original.marks.filter(geometry))
    if (doc.revision <= 1) local.dark = original.dark
  }
  return local
}
// Large scenes are written copy-on-write. The index CAS is the commit point.
async function store(doc: Doc<Stored>, scene: Scene) {
  const packed = packScene(scene)
  const data = JSON.stringify(packed)
  const bytes = bytesOf(data)
  const segments = scene.marks.filter(geometry).length
  requireThat(bytes < 240000 && segments <= maxGeometry && scene.marks.length-segments <= 350 &&
    scene.pieces.length <= 150, 'SCENE_FULL', '场景已满，请精简绘制或棋子')
  const previous = doc.value.parts || []
  const assets = Array.from(new Set(scene.pieces.map((t) => t.asset)))
  const parts: string[] = []
  try {
    if (bytes > 58000) await splitParts('part', data, parts)
    doc.value = { assets, initialized: true, ...(parts.length ? { parts } : { data: packed }) }
    const res = await save(doc)
    for (const key of previous) await db.delete(key).catch(() => null)
    return res.revision
  } catch (e) {
    for (const key of parts) await db.delete(key).catch(() => null)
    throw e
  }
}

type Lease = { user: string; until: number; gesture?: string; pose?: Point; validPose?: Point; revision?: number; at?: number }
type Change = { id: string; before?: Piece | Mark; after?: Piece | Mark; path?: Point[]; removedAt?: number }
type ObjectHistory = { changes: Change[]; key: 'marks' | 'pieces' }
type History = ObjectHistory | { key: 'terrain'; before: Scene['terrain']; after: Scene['terrain'] }
type Snapshot = {
  revision: number
  scene: Scene
  projected: ReturnType<typeof explore>
  tracking?: { at: number; sent: number; key: string; mask: string; edges: string; visible: (p: Point) => boolean }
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
  const sameTerrain = !!old.terrain && !!next.terrain && old.terrain.version === next.terrain.version &&
    old.terrain.data === next.terrain.data
  return { ...next, ...(sameTerrain ? { terrain: undefined, sameTerrain: true } : {}),
    memory: '', pieces: delta(old.pieces, next.pieces), marks: delta(old.marks, next.marks) }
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
function changes(old: Scene, scene: Scene, key: ObjectHistory['key'], paths: Map<string, Point[]>): History {
  const before = new Map<string, Mark | Piece>(),
    after = new Map<string, Mark | Piece>()
  for (const p of old[key]) before.set(p.id, p)
  for (const p of scene[key]) after.set(p.id, p)
  const ids = Array.from(new Set([...before.keys(), ...after.keys()]))
  return {
    key,
    changes: ids.flatMap((id, index) => {
      if (before.get(id)?.version === after.get(id)?.version) return []
      // IDs from the original scene come first, in their original stacking order.
      const removedAt = key === 'marks' && !after.has(id) ? index : undefined
      return [{ id, before: before.get(id), after: after.get(id), path: paths.get(id), removedAt }]
    }),
  }
}
function restore(
  scene: Scene,
  h: History,
  undo: boolean,
  gm: boolean,
  board: Board,
  busy: (id: string) => boolean,
  view: ReturnType<typeof sight>,
) {
  requireThat(h, 'REVISION_CONFLICT', '暂无可撤销的编辑')
  if (h.key === 'terrain') {
    allow(gm)
    const expected = undo ? h.after : h.before
    const replacement = undo ? h.before : h.after
    const current = scene.terrain
    const content = (t: Scene['terrain']) => t?.data ? JSON.stringify({ ...t, version: 0 }) : ''
    fresh(content(current) === content(expected))
    // Keep the revision even when undoing the first stroke, so stale edits cannot replay.
    scene.terrain = { ...(replacement ?? { ...h.after!, data: '', material: 'map', color: '#887868', patternScale: 100 }),
      version: (current?.version ?? 0) + 1 }
    return
  }
  const list: (Piece | Mark)[] = scene[h.key]
  const colliders = view.geometry.colliders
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
    if (existing && replacement && !('points' in existing) && !('points' in replacement)) {
      const via = c.path || []
      const route = [existing, ...(undo ? via.slice().reverse() : via), replacement]
      requireThat(!waypointsBlocked(route, colliders), 'BLOCKED_BY_WALL', '路径被墙体阻挡')
    }
    if (!replacement) fresh(!scene.battle.ids.includes(c.id))
    if (existing && replacement) list[list.indexOf(existing)] = clone(replacement)
    else if (existing) list.splice(list.indexOf(existing), 1)
    else if (replacement) list.splice(undo ? c.removedAt ?? list.length : list.length, 0, clone(replacement))
  }
}
async function storeSeed(id: string, scene: Scene) {
  await store({ key: `seed:${id}`, revision: 0, value: { assets: [] } }, scene)
}
async function dropStored(doc: Doc<Stored>) {
  await db.delete(doc.key, { ifRevision: doc.revision })
  for (const k of doc.value.parts || []) await db.delete(k)
  rooms.delete(doc.key)
}
async function dropSeed(id: string) {
  const seed = await db.get<Stored>(`seed:${id}`)
  if (seed) await dropStored(seed)
}

async function references(channel: string, maps: boolean) {
  const { items } = await db.list({ prefix: 'scene:', limit: 256 })
  const scenes = items as Doc<Stored>[]
  if (!maps) {
    const seeds = await db.list({ prefix: 'seed:', limit: 256 })
    scenes.push(...seeds.items as Doc<Stored>[])
  }
  const active = maps ? (await db.list({ prefix: 'active:', limit: 256 })).items : []
  const others = (id: string) => scenes.filter(d => d.key.endsWith(':' + id) && d.key !== `scene:${channel}:${id}`)
  return {
    used(a: Asset) {
      if (!maps) return scenes.some(d => d.value.assets.includes(a.id))
      return active.some(d => d.key !== `active:${channel}` && d.value === a.id) ||
        others(a.id).some(d => !a.importKey || !legacyScene(d, a.id))
    },
    async remove(id: string) {
      // Only delete the exact versions checked for use, never a subsequent edit.
      for (const d of scenes) if (d.key.endsWith(':' + id)) await dropStored(d)
      await dropSeed(id)
      rooms.delete(`scene:${channel}:${id}`)
      if (activeBoards.get(channel)?.board.id === id) activeBoards.delete(channel)
    },
  }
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
  let refs: Awaited<ReturnType<typeof references>> | undefined
  const done: string[] = [],
    created: string[] = [],
    skipped: Skip[] = [],
    removed: string[] = []
  {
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
          if (!a.owner) assignFolder(copy, destination(isMap ? mapLibrary(catalog).tokenFolders! : migrateFolders(catalog), undefined, folder, user))
          list.splice(list.indexOf(a) + 1, 0, copy)
          done.push(a.id)
          created.push(copy.id)
        }
        break
      case 'move': {
        const target = destination(isMap ? mapLibrary(catalog).tokenFolders! : migrateFolders(catalog), input.folderId, input.folder, user)
        each(a => assignFolder(a, target))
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
        refs = await references(channel, isMap)
        for (const a of targets) {
          const code = !a.owner ? 'BUILTIN' : !mine(a) ? 'PERMISSION_DENIED' : refs.used(a) ? 'IN_USE' : ''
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
  if (done.length) {
    await saveCatalog(catalogDoc)
    if (isMap && refs) for (const id of removed) await refs.remove(id)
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
  if (op === 'chaseSpeed') {
    const doc = await read(`chase:${user}`, defaultChaseSpeed)
    if (input.speed !== undefined) {
      requireThat(Number.isInteger(input.speed) && input.speed >= 0 && input.speed <= maxChaseSpeed)
      doc.value = input.speed
      await save(doc)
    }
    return { speed: doc.value }
  }
  const channel = ctx.channelId
  const catalogDoc = await libraryDoc()
  const catalog = catalogDoc.value
  const tree = migrateFolders(catalog)
  const mapView = mapLibrary(catalog)
  const active = await read(`active:${channel}`, 'Dungeon')
  const board = catalog.maps.find((b) => b.id === active.value) || catalog.maps[0]
  if (op === 'exportMap') {
    allow(gm)
    const target = catalog.maps.find(m => m.id === input.id)
    requireThat(target)
    const scene = await load(await read<Stored>(`scene:${channel}:${target.id}`, { assets: [] }), target)
    return {
      board: { ...target, grid: scene.grid },
      walls: scene.marks.filter(m => walls.includes(m.kind)).map(({ kind, open, points }) => ({ kind, open, points })),
    }
  }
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
  if (input.library === 'maps' && ['createFolder','renameFolder','deleteFolder','moveFolder'].includes(op)) {
    allow(libraryManager)
    const id = editFolder(mapView,input,user,true)
    await saveCatalog(catalogDoc)
    await sealchat.events.publish('vtt.changed', {})
    return {id}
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
  if (op === 'library')
    return manage(catalogDoc, input, { user, channel, libraryManager })
  if (op === 'mapThumb') {
    allow(libraryManager)
    const target = catalog.maps.find((m) => m.id === input.id)
    requireThat(target && target.url)
    const thumbUrl = attachmentUrl(input.thumbUrl)
    if (target.thumbUrl !== thumbUrl) {
      target.thumbUrl = thumbUrl
      await saveCatalog(catalogDoc)
      await sealchat.events.publish('vtt.changed', {})
    }
    return { id: target.id, thumbUrl: target.thumbUrl }
  }
  if (
    op === 'asset' ||
    op === 'map' ||
    op === 'deleteAsset' ||
    op === 'deleteMap' ||
    op === 'rename' ||
    op === 'folder' ||
    op === 'template'
  ) {
    const isMap = ['map', 'deleteMap', 'rename', 'template'].includes(op) ||
      (op === 'folder' && input.library === 'maps')
    if (isMap) allow(libraryManager)
    const list: Asset[] = isMap ? catalog.maps : catalog.assets
    const target = list.find((a) => a.id === input.id)
    let id = input.id
    let imported: Scene | undefined
    let refs: Awaited<ReturnType<typeof references>> | undefined
    if (op === 'asset' || op === 'map') {
      const a =
        op === 'map'
          ? newBoard(
              input,
              user,
              catalog.maps.find((b) => b.id === input.base),
            )
          : asset(input, user)
      assignFolder(a, destination(isMap ? mapView.tokenFolders! : tree, input.folderId, a.folder, user))
      if (op === 'map' && input.walls !== undefined) {
        requireThat(!input.base && Array.isArray(input.walls))
        imported = initialScene(a as Board)
        if (input.walls.length) edit(imported, a as Board, catalog, gm,
          { op: 'walls', items: input.walls, replace: false }, () => false)
      }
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
        else assignFolder(target, destination(isMap ? mapView.tokenFolders! : tree, input.folderId, input.name, user))
      } else {
        allow(target.owner)
        refs = await references(channel, isMap)
        requireThat(!refs.used(target), 'IN_USE', isMap ? '其他频道正在使用或保有进度' : '已有场景或模板使用该素材')
        list.splice(list.indexOf(target), 1)
      }
    }
    if (imported) await storeSeed(id, imported)
    try {
      await saveCatalog(catalogDoc)
    } catch (e) {
      if (imported) await dropSeed(id)
      throw e
    }
    if (op === 'deleteMap' && refs) await refs.remove(id)
    await sealchat.events.publish('vtt.changed', {})
    return { id }
  }
  if (op === 'switch') {
    allow(gm)
    const chosen = catalog.maps.find((b) => b.id === input.id)
    requireThat(chosen)
    // Reading a map is not a channel edit. Keep the world template until the first write.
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
  if ((op === 'walls' && input.replace) || op === 'repairWalls') fresh(input.revision === doc.revision)
  const room = roomFor(key)
  if ((activeBoards.get(channel)?.revision ?? -1) <= active.revision)
    activeBoards.set(channel, { board, revision: active.revision })
  if (!room.current || room.current.revision !== doc.revision ||
    (!doc.revision && JSON.stringify(room.current.scene.grid) !== JSON.stringify(board.grid))) {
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
      maps: full ? catalog.maps : [], mapFolders: full ? catalog.mapFolders : [],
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
  const paths = new Map<string, Point[]>()
  let id: string | string[] | undefined
  if (undo || op === 'redo') restore(scene, from[from.length - 1], undo, gm, board, busy, snapshot.projected.view)
  else {
    const result = edit(scene, board, catalog, gm, input, busy, paths, snapshot.projected.view)
    if (typeof result === 'string' || Array.isArray(result)) id = result
  }
  requireThat(scene.pieces.length <= 150, 'SCENE_FULL', '场景对象过多')
  // Undo can also restore a role that has since been assigned to another piece.
  const roles = scene.pieces.map(p => p.identityId).filter(Boolean)
  requireThat(new Set(roles).size === roles.length, 'INVALID_PARAMS', '频道角色已绑定其他棋子，请先解除原绑定')
  const projected = explore(scene, board, true, snapshot.projected)
  if (board.importKey && legacyScene(doc, board.id) && old.marks.some(geometry) && !(await db.get(`seed:${board.id}`))) {
    await storeSeed(board.id, { ...initialScene(board), marks: old.marks.filter(geometry), dark: old.dark })
  }
  const revision = await store(doc, scene)
  room.previous = snapshot
  room.current = { revision, scene, projected }
  if (undo || op === 'redo') (undo ? history.redo : history.undo).push(from.pop()!)
  else if (['spawn', 'batch', 'draw', 'walls', 'batchMarks', 'repairWalls', 'terrain'].includes(op)) {
    const delta: History = op === 'terrain' ? { key: 'terrain', before: old.terrain, after: scene.terrain }
      : changes(old, scene, op === 'spawn' || op === 'batch' ? 'pieces' : 'marks', paths)
    history.undo.push(delta)
    if (history.undo.length > 32) history.undo.shift()
    history.redo = []
  }
  if (op === 'batch') for (const item of input.items) {
    const lease = room.leases.get(item.id)
    if (lease?.user === user && lease?.gesture === input.gesture) room.leases.delete(item.id)
  }
  await sealchat.events.publishChannel('vtt.changed', { board: board.id, revision })
  const base = input.base
  if (op === 'batch' && input.gesture && base?.revision === snapshot.revision &&
      base.catalogRevision === catalogDoc.revision && base.uid === user && base.gm === gm &&
      base.libraryManager === libraryManager && base.canEdit === canEdit) {
    const change = {
      delta: diff(gm ? old : snapshot.projected.player, gm ? scene : projected.player),
      mask: projected.mask === snapshot.projected.mask ? undefined : projected.mask,
      edges: projected.edges === snapshot.projected.edges ? undefined : projected.edges,
      undo: !!history.undo.length, redo: !!history.redo.length,
    }
    if (bytesOf(JSON.stringify(change)) < 100000) return { id, revision, change }
  }
  return { id, revision }
}
sealchat.rpc.handle('vtt', async (ctx,input:any) => {
  const result:any = await rpc(ctx,input)
  if (input.op !== 'read' || !input.paged || result.unchanged) return result
  if (result.scene) result.scene = packScene(result.scene)
  const json = JSON.stringify(result)
  if (bytesOf(json) < 108000) return result
  // Recompute the authorized projection on every page, including after a role change.
  const offset = input.offset ?? 0
  requireThat(Number.isInteger(offset) && offset >= 0 && offset < json.length)
  const stamp = JSON.stringify([result.uid,result.board.id,result.revision,result.catalogRevision,
    result.gm,result.libraryManager,result.canEdit,result.preview,result.favorites,result.undo,result.redo,json.length])
  if (offset) fresh(input.stamp === stamp)
  const page = chunk(json, offset, 28000)
  return {page,stamp,next:offset+page.length<json.length ? offset+page.length : 0}
})
registerImports(sealchat, libraryDoc, saveCatalog, storeSeed, dropSeed)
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
    const colliders = view.geometry.colliders
    const bypassWalls = gm && input.bypassWalls === true
    const moving = []
    const resolved = new Map<string, Point>()
    for (const item of input.items) {
      const lease = room.leases.get(item?.id)
      const token = scene.pieces.find(t => t.id === item?.id)
      if (!lease || lease.user !== user || lease.until <= now || lease.gesture !== input.gesture ||
          !token || !valid(item) || (!gm && (token.locked || !view.ids.has(token.id)))) return
      const size = item.size
      if (size !== undefined && (!Number.isFinite(size) || size < 0.25 || size > 20)) return
      const from = lease.validPose || { x: token.x, y: token.y }
      const raw = { x: item.x, y: item.y }
      const dest = !bypassWalls && colliders.length ? resolveMove(from, raw, colliders, board, true).point : raw
      resolved.set(token.id, dest)
      moving.push({ id: token.id, point: { x: dest.x, y: dest.y, ...(size !== undefined ? { size } : {}) } })
    }
    for (const item of moving) {
      const lease = room.leases.get(item.id)!
      lease.until = now + 5000
      lease.validPose = resolved.get(item.id)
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
    const prior = snapshot.tracking
    let pendingLight: { key: string; poses: Map<string, Point>; view: ReturnType<typeof sight> } | undefined
    if (source && (!prior || now - prior.at >= 180)) {
      const poses = new Map<string, Point>()
      for (const [id, lease] of room.leases)
        if (lease.pose && lease.revision === revision && now - lease.at! < 1200) poses.set(id, lease.pose)
      const key = JSON.stringify(Array.from(poses))
      if (prior?.key !== key) pendingLight = { key, poses, view: trackingSight(scene, board, poses, view) }
      else prior.at = now
    }
    // Visibility gates the position; rasterization and packing can wait until after it.
    const canSee = pendingLight?.view.visible ?? (prior && now - prior.at < 1200 ? prior.visible : view.visible)
    const visible = moving.filter(m => view.ids.has(m.id) && canSee(m.point))
    if (visible.length) await sealchat.realtime.broadcast('vtt', { ...base, moving: visible })
    if (visible.length !== moving.length)
      await sealchat.realtime.broadcast('vtt', { ...base, moving }, { audience: 'managers' })
    if (pendingLight) {
      const frame = lightingFrame(scene, board, pendingLight, snapshot.projected)
      const same = prior && frame.mask === prior.mask && frame.edges === prior.edges
      snapshot.tracking = { at: Date.now(), sent: same ? prior.sent : 0, key: pendingLight.key,
        mask: frame.mask, edges: frame.edges, visible: frame.view.visible }
    }
    const current = snapshot.tracking
    if (source && current && (!current.sent || now - current.sent >= 650)) {
      const lighting = lightPatch(snapshot.projected.mask, current.mask, snapshot.projected.edges, current.edges)
      const payload = 'mask' in lighting ? { lighting: lighting.mask, edges: lighting.edges } : { lightPatch: lighting }
      await sealchat.realtime.broadcast('vtt', { ...base, ...payload })
      current.sent = Date.now()
    }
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
