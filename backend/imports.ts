import type { ChannelAppBackendContext, SealChatBackendApi } from '@sealchat/channel-app-sdk'
import {
  defaultGrid,
  initialScene,
  piece,
  walls,
  type Asset,
  type Board,
  type Catalog,
  type Mark,
  type Scene,
} from '../src/model.ts'
import { allow, asset, newBoard, requireThat, uid } from './actions.ts'
import { maxGeometry } from '../src/geometry.ts'
import { assignFolder, create, editTemplate, mapLibrary, migrateFolders } from './templates.ts'

type Library = { key: string; revision: number; value: Catalog; parts?: string[] }
type Draft = {
  board: Board
  scene: Scene
  owner: string
  until: number
  count: number
  offset: number
  path: string[]
}
function key(value: unknown) {
  requireThat(typeof value === 'string' && /^[a-f0-9]{64}$/.test(value))
  return value
}
function number(value: unknown, min: number, max: number) {
  requireThat(typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max)
  return value
}
function path(value: unknown): string[] {
  requireThat(Array.isArray(value) && value.length > 0 && value.length <= 5, 'INVALID_PARAMS', '目录必须为 1 至 5 层')
  return value.map((n) => {
    requireThat(typeof n === 'string' && n.trim() && n.length <= 64, 'INVALID_PARAMS', '文件夹名称需在 64 字以内')
    return n.trim()
  })
}
function folder(c: Catalog, kind: string, names: string[], user: string) {
  requireThat(kind === 'map' || kind === 'token')
  const tree = migrateFolders(kind === 'map' ? mapLibrary(c) : c)
  let parent = ''
  for (const name of names) {
    const node = tree.find((f) => f.name === name && f.parentId === parent) || create(tree, name, parent, user)
    parent = node.id
  }
  return tree.find((n) => n.id === parent)!
}
function token(c: Catalog, row: any, user: string) {
  const name = row.name
  requireThat(typeof name === 'string' && name.trim() && name.length <= 64)
  const a: Asset = row.url
    ? asset(row, user)
    : { name, id: uid(), url: '', source: 'Unknown', owner: user, folder: '' }
  a.importKey = key(row.key)
  if (row.portrait) a.portrait = asset({ name, url: row.portrait }, user).url
  if (typeof row.category === 'string') a.category = row.category.slice(0, 32)
  assignFolder(a, folder(c, 'token', path(row.path), user))
  const width = number(row.width, 0.25, 20),
    height = number(row.height, 0.25, 20)
  c.assets.push(a)
  const bars = []
  if (row.hp) {
    bars.push({ name: 'HP', value: row.hp.value, max: Math.max(1, row.hp.max), color: '#6cdb97', private: true })
    if (row.hp.temp > 0)
      bars.push({ name: '临时', value: row.hp.temp, max: row.hp.temp, color: '#72b7ef', private: true })
  }
  editTemplate(c, { ids: [a.id], patch: { size: Math.max(width, height), bars, shareVision: false } }, user, true)
  if (width !== height) a.preset!.aspect = width / height
  return a
}
function segment(data: any, board: Board): Mark {
  const base = { id: uid(), version: 1, fill: false, dash: 'solid', width: 5, text: '', opacity: 1 }
  // Keep off-image endpoints: clipping each coordinate independently would change the slope.
  const coord = (v: unknown) => number(v, -65536, 65536)
  if (Array.isArray(data)) {
    const [x, y, u, v, k, open] = data
    requireThat(data.length === 6 && Number.isInteger(k) && walls[k] && (open === 0 || open === 1))
    return {
      ...base,
      kind: walls[k],
      open: !!open,
      color: '#ff7373',
      points: [
        { x: coord(x), y: coord(y) },
        { x: coord(u), y: coord(v) },
      ],
    }
  }
  const x = coord(data.x),
    y = coord(data.y)
  const bright = number(data.bright, 0, 10000),
    dim = number(data.dim, 0, 10000)
  const radius = Math.max(bright, dim) * board.grid.size
  requireThat(typeof data.color === 'string' && /^#[a-f0-9]{6}$/i.test(data.color))
  return {
    ...base,
    kind: 'light',
    color: data.color,
    opacity: number(data.alpha, 0, 1),
    open: !!data.off,
    points: [
      { x, y },
      { x: x + radius, y },
    ],
    beam: {
      bright: radius ? (bright * board.grid.size) / radius : 0,
      angle: number(data.angle, 0, 360),
      direction: number(data.rotation, -360, 360),
    },
  }
}

export function registerImports(
  api: SealChatBackendApi,
  read: () => Promise<Library>,
  save: (doc: Library) => Promise<void>,
  store: (id: string, scene: Scene) => Promise<void>,
  drop: (id: string) => Promise<void>,
) {
  // Drafts are private to a caller. A recycled worker can be retried from import.map.
  const drafts = new Map<string, Draft>()
  const run = async (op: string, ctx: ChannelAppBackendContext, input: any) => {
    const actor = ctx.executionUser,
      channel = ctx.channelId
    requireThat(actor?.id && channel, 'USER_CONTEXT_REQUIRED')
    allow(ctx.instance.scope === 'world' && actor.canManageWorld === true)
    const user = actor.id
    const owner = JSON.stringify([user, channel, ctx.caller?.instanceId, ctx.caller?.type])
    if (op === 'inspect') return { channel, maxGeometry, maxPieces: 150, maxDepth: 5, maxFolders: 100 }
    if (op === 'geometry') {
      const draft = drafts.get(input.draft)
      requireThat(draft && draft.owner === owner && draft.until > Date.now(), 'NOT_FOUND', '暂存已过期，请重试')
      requireThat(
        Array.isArray(input.items) &&
          input.items.length > 0 &&
          input.items.length <= 200 &&
          input.offset === draft.offset &&
          draft.offset + input.items.length <= draft.count,
      )
      draft.scene.marks.push(...input.items.map((item: any) => segment(item, draft.board)))
      draft.offset += input.items.length
      return { offset: draft.offset }
    }
    const doc = await read(),
      c = doc.value
    const lookup = (id: string) => {
      const valid = key(id)
      return c.maps.find((a) => a.importKey === valid) || c.assets.find((a) => a.importKey === valid)
    }
    if (op === 'prepare' || op === 'status') {
      requireThat(Array.isArray(input.keys) && input.keys.length <= 300)
      return { ids: input.keys.map((id: string) => lookup(id)?.id || null), revision: doc.revision }
    }
    if (op === 'folders' || op === 'tokens') {
      requireThat(Array.isArray(input.items) && input.items.length > 0 && input.items.length <= 50)
      const ids = input.items.map((row: any) =>
        op === 'folders' ? folder(c, row.kind, path(row.path), user).id : (lookup(row.key) || token(c, row, user)).id,
      )
      await save(doc)
      await api.events.publish('vtt.changed', {})
      return { ids }
    }
    if (op === 'map') {
      const old = lookup(input.key)
      if (old) return { id: old.id }
      const board = newBoard({ ...input, grid: { ...defaultGrid, ...input.grid } }, user)
      board.importKey = key(input.key)
      const scene = initialScene(board)
      scene.dark = !!input.dark
      scene.fogEnabled = !!input.vision
      requireThat(Array.isArray(input.pieces) && input.pieces.length <= 150)
      for (const p of input.pieces) {
        const a = c.assets.find((a) => a.id === p.asset)
        requireThat(a, 'NOT_FOUND', '棋子模板不存在')
        const t = piece(uid(), a, { x: number(p.x, 0, board.width), y: number(p.y, 0, board.height) }, c.tokenFolders)
        t.hidden = !!p.hidden
        t.rotation = number(p.rotation, -360, 360)
        if (typeof p.name === 'string') t.name = p.name.slice(0, 64)
        scene.pieces.push(t)
      }
      const count = number(input.count, 0, maxGeometry)
      requireThat(Number.isInteger(count))
      for (const [id, d] of drafts)
        if (d.until < Date.now() || (d.owner === owner && d.board.importKey === board.importKey)) drafts.delete(id)
      requireThat(drafts.size < 24, 'RUNTIME_BUSY', '有过多未完成的地图')
      drafts.set(board.id, {
        owner,
        board,
        scene,
        count,
        offset: 0,
        until: Date.now() + 600000,
        path: path(input.path),
      })
      return { draft: board.id }
    }
    const draft = drafts.get(input.draft)
    requireThat(draft && draft.owner === owner && draft.until > Date.now(), 'NOT_FOUND', '暂存已过期，请重试')
    const { board, scene } = draft
    requireThat(draft.offset === draft.count && scene.pieces.every((t) => c.assets.some((a) => a.id === t.asset)))
    const old = lookup(board.importKey!)
    if (old) return { id: old.id }
    assignFolder(board, folder(c, 'map', draft.path, user))
    c.maps.push(board)
    await store(board.id, scene)
    try {
      await save(doc)
    } catch (e) {
      await drop(board.id)
      throw e
    }
    drafts.delete(board.id)
    await api.events.publish('vtt.changed', {})
    return { id: board.id }
  }
  for (const op of ['inspect', 'prepare', 'status', 'folders', 'tokens', 'map', 'geometry', 'commit'])
    api.rpc.handle('import.' + op, (ctx, input) => run(op, ctx, input || {}))
}
