import {
  ancestors, managerFields, tokenDefaults,
  type Asset, type Catalog, type TokenDefaults, type TokenFolder, type TokenPreset,
} from '../src/model.ts'
import { allow, changeAttributes, clone, copyOf, requireThat, uid } from './actions.ts'

// Deterministic across reads before the first catalog write. Legacy names are literal, not paths.
export function migrateFolders(c: Catalog): TokenFolder[] {
  if (c.tokenFolders) return c.tokenFolders
  const names = Array.from(new Set([...(c.folders?.assets || []), ...c.assets.map(a => a.folder)]))
  const tree = names.map((name, i) => {
    const owners = new Set(c.assets.filter(a => a.folder === name).map(a => a.owner))
    return { id: `legacy-${i}`, parentId: '', name, owner: owners.size === 1 ? [...owners][0] : '' }
  })
  for (const a of c.assets) a.folderId = tree.find(f => f.name === a.folder)!.id
  c.tokenFolders = tree
  return tree
}

// Share the tree operations, but keep map and token namespaces independent.
export function mapLibrary(c: Catalog): Catalog {
  c.folders ??= { assets: [], maps: [] }
  const view: Catalog = { maps: [], assets: c.maps, tokenFolders: c.mapFolders,
    folders: { maps: [], assets: c.folders.maps } }
  c.mapFolders = migrateFolders(view)
  return view
}

function nameOf(value: unknown, max = 64) {
  requireThat(typeof value === 'string' && value.trim() && value.length <= max, 'INVALID_PARAMS', '名称无效')
  return value.trim()
}
function folder(tree: TokenFolder[], id: string) {
  const node = tree.find(f => f.id === id)
  requireThat(node, 'NOT_FOUND', '文件夹不存在')
  return node
}
export function create(tree: TokenFolder[], name: string, parentId: string, owner: string) {
  if (parentId) folder(tree, parentId)
  requireThat(tree.length < 100, 'INVALID_PARAMS', '文件夹数量已达上限')
  requireThat(ancestors(tree, parentId).length < 5, 'INVALID_PARAMS', '文件夹最多五层')
  requireThat(!tree.some(f => f.parentId === parentId && f.name === name), 'INVALID_PARAMS', '文件夹已存在')
  const node = { id: uid(), name, parentId, owner }
  tree.push(node)
  return node
}
export function destination(tree: TokenFolder[], id: string | undefined, name: string, owner: string) {
  if (id) return folder(tree, id)
  const root = nameOf(name)
  return tree.find(f => !f.parentId && f.name === root) || create(tree, root, '', owner)
}
export function assignFolder(a: Asset, f: TokenFolder) {
  a.folderId = f.id
  a.folder = f.name
}

export function editFolder(c: Catalog, input: any, user: string, manager: boolean) {
  const tree = migrateFolders(c)
  const parentId = input.parentId ?? ''
  c.folders ??= { maps: [], assets: [] }
  const legacy = c.folders.assets
  if (input.op === 'createFolder') {
    const node = create(tree, nameOf(input.name), parentId, user)
    if (!parentId) legacy.push(node.name)
    return node.id
  }
  const node = input.id ? folder(tree, input.id) : tree.find(f => !f.parentId && f.name === (input.from ?? input.name))
  requireThat(node, 'NOT_FOUND', '文件夹不存在')
  const branch = tree.filter(f => ancestors(tree, f.id).includes(node))
  const inside = c.assets.filter(a => branch.some(f => f.id === a.folderId))
  if (input.op === 'copyFolder') {
    const stem = node.name.slice(0, 24) + ' 副本'
    let name = stem
    for (let i = 2; tree.some(f => f.parentId === node.parentId && f.name === name); i++) name = `${stem} ${i}`
    const copies = new Map<string, TokenFolder>()
    // A moved subtree can precede its parent in storage.
    branch.sort((a, b) => ancestors(tree, a.id).length - ancestors(tree, b.id).length)
    for (const f of branch) {
      const copy: TokenFolder = create(tree, f === node ? name : f.name, copies.get(f.parentId)?.id || f.parentId, user)
      const source = manager ? f : publicTemplate(f)
      if (source.preset) copy.preset = clone(source.preset)
      copies.set(f.id, copy)
    }
    for (const a of inside) {
      const target = copies.get(a.folderId!)!
      const copy = copyOf(manager ? a : publicTemplate(a), user, a.name, target.name)
      assignFolder(copy, target)
      c.assets.push(copy)
    }
    if (!node.parentId) legacy.push(name)
    return copies.get(node.id)!.id
  }
  if (input.op === 'deleteFolder')
    requireThat(!inside.length && branch.length === 1, 'NOT_EMPTY', '文件夹不为空')
  allow(manager || (branch.every(f => f.owner === user) && inside.every(a => a.owner === user)))
  const index = node.parentId ? -1 : legacy.indexOf(node.name)
  if (index >= 0) legacy.splice(index, 1)
  if (input.op === 'deleteFolder') tree.splice(tree.indexOf(node), 1)
  else {
    const moving = input.op === 'moveFolder'
    const name = moving ? node.name : nameOf(input.to)
    const parent = moving ? parentId : node.parentId
    if (parent) requireThat(!branch.includes(folder(tree, parent)), 'INVALID_PARAMS', '不能移入自身或子目录')
    requireThat(!tree.some(f => f !== node && f.parentId === parent && f.name === name), 'INVALID_PARAMS', '文件夹已存在')
    node.parentId = parent
    node.name = name
    if (!parent && (index >= 0 || moving)) legacy.push(name)
    requireThat(branch.every(f => ancestors(tree, f.id).length <= 5), 'INVALID_PARAMS', '文件夹最多五层')
    for (const a of inside) if (a.folderId === node.id) assignFolder(a, node)
  }
  return node.id
}

export function publicTemplate<T extends Asset | TokenFolder>(target: T): T {
  if ('url' in target && (target.importKey || target.portrait)) {
    const visible = { ...target }
    if ('importKey' in visible) delete visible.importKey
    if ('portrait' in visible) delete visible.portrait
    target = visible
  }
  if (!target.preset) return target
  const preset = { ...target.preset }
  for (const k of managerFields) delete preset[k]
  if (preset.bars) preset.bars = preset.bars.filter(b => !b.private)
  return { ...target, preset }
}

// A null field restores inheritance. Untouched fields, including inaccessible ones, survive a batch edit.
export function editTemplate(c: Catalog, input: any, user: string, manager: boolean) {
  const tree = migrateFolders(c)
  const { patch, ids } = input
  requireThat(patch && typeof patch === 'object' && !Array.isArray(patch))
  const keys = Object.keys(patch) as (keyof TokenDefaults)[]
  const defaults = tokenDefaults()
  const values: TokenPreset = {}
  for (const k of keys) {
    requireThat(Object.prototype.hasOwnProperty.call(defaults, k))
    allow(manager || !managerFields.includes(k))
    if (patch[k] === null) continue
    requireThat(typeof patch[k] === typeof defaults[k])
    if (k === 'bars') {
      requireThat(Array.isArray(patch.bars) && patch.bars.every((b: any) => b && typeof b === 'object'))
      allow(manager || !patch.bars.some((b: any) => b.private))
    }
    Object.assign(values, { [k]: patch[k] })
  }
  const checked = changeAttributes(defaults, values, manager)
  const apply = (target: Asset | TokenFolder) => {
    allow(manager || target.owner === user)
    const preset = { ...target.preset }
    for (const k of keys) {
      if (k === 'bars') allow(manager || !preset.bars?.some(b => b.private))
      if (patch[k] === null) delete preset[k]
      else Object.assign(preset, { [k]: clone(checked[k]) })
    }
    if (Object.keys(preset).length) target.preset = preset
    else delete target.preset
  }
  if (input.folderId) {
    const node = folder(tree, input.folderId)
    allow(manager || c.assets.every(a => a.owner === user || !ancestors(tree, a.folderId).includes(node)))
    apply(node)
    return node.id
  }
  requireThat(Array.isArray(ids) && ids.length && ids.length <= 200 && new Set(ids).size === ids.length)
  if (input.saveAs || input.name !== undefined) requireThat(ids.length === 1)
  return ids.map((id: string) => {
    const a = c.assets.find(a => a.id === id)
    requireThat(a, 'NOT_FOUND', '棋子素材不存在')
    if (input.saveAs) {
      const copy = copyOf(a, user, nameOf(input.name, 64), a.folder)
      delete copy.preset
      assignFolder(copy, destination(tree, input.destination, '我的上传', user))
      apply(copy)
      c.assets.push(copy)
      return copy.id
    }
    apply(a)
    if (input.name !== undefined) a.name = nameOf(input.name, 64)
    return a.id
  })
}
