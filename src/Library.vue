<script lang="ts">
import { ref as sessionRef } from 'vue'
const autoCompress = sessionRef(true)
</script>

<script setup lang="ts">
import { createThumbnail, prepareImage } from './imageCompression'
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { libraryDrag, thumb, url } from './assets'
import { downloadMap, readMapFile } from './mapTransfer'
import { mapGeometry } from './wallData'
import { ancestors, defaultGrid, type Asset, type TokenFolder } from './model'
import TokenTemplate from './TokenTemplate.vue'
import type { Numbering } from './deployment'
import type { connection } from './connection'
import Icon from './Icon.vue'
import LibraryForm from './LibraryForm.vue'
import { selection } from './librarySelection'
const props = defineProps<{ api: ReturnType<typeof connection>; tab: string; numbering: Numbering }>()
const emit = defineEmits<{
  close: []; spawn: [ids: string[], folderId?: string]; tab: [tab: string]
  dragTokens: [ids: string[], folderId?: string]; endDrag: []; numbering: [mode: Numbering]
}>()
const { state, update, upload } = props.api
type FormKind = 'move' | 'rename' | 'grid' | 'delete'
type Skip = { id: string; code: string }
type Result = { done: string[]; created: string[]; skipped: Skip[] }
type Action = { key: string; icon: string; label: string; n: number; danger?: boolean; run: () => void }
const query = ref(''),
  folder = ref(''),
  progress = ref(''),
  report = ref(''),
  tone = ref<'error' | 'warn' | 'ok'>('error'),
  dragging = ref(false),
  folderEdit = ref<'' | 'new' | 'rename'>(''),
  folderName = ref(''),
  form = ref<FormKind | ''>(''),
  formIds = ref<string[]>([]),
  renaming = ref(''),
  renameValue = ref(''),
  dropFolder = ref<string>(),
  menu = ref<{ x: number; y: number; ids: string[] }>(),
  marquee = ref<{ left: number; top: number; width: number; height: number }>(),
  folderInput = ref<HTMLInputElement>(),
  gallery = ref<HTMLElement>(),
  input = ref<HTMLInputElement>()
const touch = matchMedia('(pointer: coarse)').matches
const maps = computed(() => props.tab === 'maps')
const library = computed(() => (maps.value ? 'maps' : 'assets'))
const entries = computed<Asset[]>(() => (maps.value ? state.value!.catalog.maps : state.value!.catalog.assets))
const writable = computed(() => !!state.value?.canEdit && !state.value.preview && (!maps.value || state.value.libraryManager))
const manageable = (a: Asset) => writable.value && (state.value!.libraryManager || a.owner === state.value!.uid)
const deletable = (a: Asset) => manageable(a) && !!a.owner
const tabEntries = computed(() =>
  props.tab === 'favorites' ? entries.value.filter((a) => state.value!.favorites.includes(a.id)) : entries.value,
)
const template = ref<{ assets?: Asset[]; folder?: TokenFolder }>()
const tree = computed(() => (maps.value ? state.value!.catalog.mapFolders : state.value!.catalog.tokenFolders) || [])
const current = computed(() => tree.value.find(f => f.id === folder.value))
const path = computed(() => ancestors(tree.value, folder.value))
const collapsed = ref(new Set<string>())
const location = (a: Asset) => a.folderId || ''
const folderList = computed(() => {
  const counts = new Map<string, number>()
  for (const a of tabEntries.value) counts.set(location(a), (counts.get(location(a)) || 0) + 1)
  const rows: { id: string; name: string; title: string; depth: number; count: number; children: boolean; visible: boolean; preset?: boolean }[] = []
  {
    function visit(parent: string, depth: number, prefix: string, visible: boolean) {
      for (const f of tree.value.filter(f => f.parentId === parent)) {
        const title = prefix + f.name
        const row = { id: f.id, name: f.name, title, depth, count: counts.get(f.id) || 0,
          children: false, visible, preset: !!f.preset }
        const start = rows.length
        rows.push(row)
        visit(f.id, depth + 1, title + ' / ', visible && !collapsed.value.has(f.id))
        row.children = rows.length > start + 1
        if (props.tab === 'favorites' && !row.count && !row.children) rows.pop()
      }
    }
    visit('', 0, '', true)
  }
  return rows
})
const folders = computed(() => folderList.value.map(f => f.id))
const folderDrag = 'application/x-vtt-folder'
const draggingTokens = ref(false)
const moving = ref(false)
const parent = ref('')
async function moveFolder(id: string, parentId: string) {
  if (await update({ op: 'moveFolder', library: library.value, id, parentId })) {
    moving.value = false
    collapsed.value.delete(parentId)
    folder.value = id
  }
}
const filtered = computed(() =>
  tabEntries.value.filter(
    (a) =>
      (!folder.value || location(a) === folder.value) &&
      (!query.value || a.name.toLowerCase().includes(query.value.toLowerCase())),
  ),
)
const mapPreviewLimit = 5
const expandAllMaps = ref(false)
const showThumb = (index: number) => !maps.value || expandAllMaps.value || index < mapPreviewLimit
const thumbFailed = ref(new Set<string>())
function thumbSrc(a: Asset) {
  const src = thumb(a)
  return thumbFailed.value.has(`${a.id}:${src}`) ? url(a) : src
}
function onThumbError(a: Asset) {
  const src = thumb(a)
  const key = `${a.id}:${src}`
  if (src !== url(a) && !thumbFailed.value.has(key)) {
    thumbFailed.value = new Set([...thumbFailed.value, key])
  }
}
const {
  ids: picked,
  mode: selectMode,
  items: pickedItems,
  active: selecting,
  has,
  set: pick,
  only,
  toggle,
  range,
  all,
  clear,
} = selection(filtered)
function toggleMode() {
  if (selecting.value) clear()
  else selectMode.value = true
}
const folderTools = computed(() => writable.value && props.tab !== 'favorites')
const inFolder = computed(() => entries.value.filter(a => location(a) === folder.value ||
  (!maps.value && ancestors(tree.value, a.folderId).some(f => f.id === folder.value))))
const owned = (f: TokenFolder) => state.value!.libraryManager || f.owner === state.value!.uid
const canRenameFolder = computed(
  () => folderTools.value && !!folder.value && inFolder.value.every(manageable) &&
    (maps.value || tree.value.filter(f => ancestors(tree.value, f.id).includes(current.value!)).every(owned)),
)
const canDeleteFolder = computed(
  () => canRenameFolder.value && !inFolder.value.length &&
    !tree.value.some(f => f.parentId === folder.value),
)
const byIds = (ids: string[]) => entries.value.filter((a) => ids.includes(a.id))
const formItems = computed(() => byIds(formIds.value).filter(form.value === 'delete' ? deletable : manageable))
watch(
  () => props.tab,
  () => {
    folder.value = query.value = report.value = renaming.value = form.value = folderEdit.value = ''
    expandAllMaps.value = false
    dragging.value = false
    moving.value = false
    template.value = undefined
    menu.value = undefined
    clear()
  },
)
watch(folders, (list) => {
  if (folder.value && !list.includes(folder.value)) folder.value = ''
})
watch(folder, () => {
  expandAllMaps.value = false
  moving.value = false
  folderEdit.value = ''
  for (const f of path.value.slice(0, -1)) collapsed.value.delete(f.id)
})
watch(query, () => {
  expandAllMaps.value = false
})
let noticeTimer = 0
function notify(text: string, kind: 'error' | 'warn' | 'ok') {
  report.value = text
  tone.value = kind
  clearTimeout(noticeTimer)
  if (kind === 'ok') noticeTimer = window.setTimeout(() => (report.value = ''), 4000)
}
onBeforeUnmount(() => {
  clearTimeout(noticeTimer)
  clearTimeout(press)
  window.removeEventListener('pointerdown', outside, true)
})
const reasons: Record<string, string> = {
  IN_USE: '正被场景使用',
  BUILTIN: '内置',
  PERMISSION_DENIED: '无权限',
  NOT_FOUND: '已不存在',
}
function summarize(verb: string, done: number, skipped: Skip[], names: Map<string, string>) {
  let text = `已${verb} ${done} 项`
  if (skipped.length) {
    const groups = new Map<string, string[]>()
    for (const s of skipped) groups.set(s.code, [...(groups.get(s.code) || []), names.get(s.id) || s.id])
    text += `；跳过 ${skipped.length} 项：` + Array.from(groups, ([code, list]) =>
      `${code === 'IN_USE' && maps.value ? '其他频道正在使用或保有进度' : reasons[code] || code}（${list.slice(0, 3).join('、')}${list.length > 3 ? ' 等' : ''}）`).join('，')
  }
  notify(text, skipped.length ? 'warn' : 'ok')
}
// One request per 200 ids; the server commits each request as a whole.
async function batch(action: string, ids: string[], extra: Record<string, unknown> = {}) {
  const total: Result = { done: [], created: [], skipped: [] }
  for (let i = 0; i < ids.length; i += 200) {
    const r: Result | undefined = await update({
      op: 'library', library: library.value, action, ids: ids.slice(i, i + 200), ...extra,
    })
    if (!r) return i ? total : undefined
    total.done.push(...r.done)
    total.created.push(...r.created)
    total.skipped.push(...r.skipped)
  }
  return total
}
async function switchTo(id: string) {
  if (await update({ op: 'switch', id })) emit('close')
}
function place(items: Asset[]) {
  emit('spawn', items.map(a => a.id))
}
function favorite(items: Asset[], value: boolean) {
  void update({ op: 'favorite', ids: items.map((a) => a.id), value })
}
async function copy(items: Asset[]) {
  const r = await batch('copy', items.map((a) => a.id))
  if (!r?.created.length) return
  const made = byIds(r.created)
  notify(`已复制 ${r.created.length} 项${props.tab === 'favorites' ? '到棋子库' : ''}`, 'ok')
  if (props.tab === 'favorites') return
  if (made.some((a) => !filtered.value.includes(a))) {
    const places = new Set(made.map(location))
    folder.value = places.size === 1 ? location(made[0]) : ''
    query.value = ''
    await nextTick()
  }
  // A single copy goes straight to naming; several stay selected for the next batch step.
  if (made.length === 1) startRename(made[0])
  else pick(r.created)
}
function startRename(a: Asset) {
  menu.value = undefined
  renaming.value = a.id
  renameValue.value = a.name
  nextTick(() => {
    const el = gallery.value?.querySelector<HTMLInputElement>(`article[data-id="${a.id}"] .rename input`)
    el?.focus()
    el?.select()
  })
}
async function saveRename(a: Asset) {
  if (renaming.value !== a.id) return
  renaming.value = ''
  const name = renameValue.value.trim()
  if (name && name !== a.name) await batch('rename', [a.id], { names: { [a.id]: name } })
}
function openForm(kind: FormKind, items: Asset[]) {
  menu.value = undefined
  folderEdit.value = ''
  formIds.value = items.map((a) => a.id)
  form.value = kind
}
const verbs: Record<FormKind, string> = { move: '移动', rename: '重命名', grid: '更新网格', delete: '删除' }
async function submitForm(payload: Record<string, unknown>) {
  const kind = form.value as FormKind
  const all = byIds(formIds.value)
  const allowed = formItems.value
  const names = new Map(all.map((a) => [a.id, a.name]))
  const local: Skip[] = all
    .filter((a) => !allowed.includes(a))
    .map((a) => ({ id: a.id, code: kind === 'delete' && !a.owner ? 'BUILTIN' : 'PERMISSION_DENIED' }))
  const r = await batch(kind, allowed.map((a) => a.id), payload)
  if (!r) return
  form.value = ''
  if (kind === 'delete') clear()
  summarize(verbs[kind], r.done.length, [...local, ...r.skipped], names)
}
function actionsFor(items: Asset[]): Action[] {
  const s = state.value!
  const n = items.length
  if (!n) return []
  const list: Action[] = []
  if (maps.value) {
    if (n === 1) {
      list.push({ key: 'open', icon: 'map', label: '切换到此地图', n: s.board.id === items[0].id ? 0 : 1,
        run: () => switchTo(items[0].id) })
      list.push({ key: 'exportMap', icon: 'save', label: '导出 DD2VTT', n: Number(s.gm && !s.preview && !progress.value),
        run: () => exportMap(items[0].id) })
    }
  } else {
    list.push({ key: 'place', icon: 'map-pin', label: n > 1 ? '放置到地图' : '放置', n: s.canEdit && !s.preview ? n : 0,
      run: () => place(items) })
    const starred = items.every((a) => s.favorites.includes(a.id))
    list.push({ key: 'favorite', icon: starred ? 'star-off' : 'star', label: starred ? '取消收藏' : '收藏',
      n: s.canEdit ? n : 0, run: () => favorite(items, !starred) })
  }
  list.push({ key: 'copy', icon: 'copy', label: '复制', n: writable.value ? n : 0, run: () => copy(items) })
  const own = items.filter(manageable).length
  if (!maps.value) list.push({ key: 'preset', icon: 'settings', label: n > 1 ? '批量编辑模板' : '编辑模板',
    n: own, run: () => { template.value = { assets: items.filter(manageable) } } })
  list.push({ key: 'rename', icon: 'pencil', label: n > 1 ? '批量重命名' : '重命名', n: own,
    run: () => (n > 1 ? openForm('rename', items) : startRename(items[0])) })
  list.push({ key: 'move', icon: 'folder-input', label: '移动到…', n: own, run: () => openForm('move', items) })
  if (maps.value) list.push({ key: 'grid', icon: 'grid-3x3', label: '网格模板', n: own, run: () => openForm('grid', items) })
  list.push({ key: 'delete', icon: 'trash-2', label: '删除', n: items.filter(deletable).length, danger: true,
    run: () => openForm('delete', items) })
  return list
}
const barActions = computed(() => actionsFor(pickedItems.value))
const menuActions = computed<Action[]>(() => {
  if (!menu.value) return []
  if (menu.value.ids.length) return actionsFor(byIds(menu.value.ids))
  const node = current.value
  if (!node) return []
  const n = Number(canRenameFolder.value)
  return [
    { key: 'place', icon: 'map-pin', label: '放置全部棋子', n: inFolder.value.length,
      run: () => emit('spawn', [], node.id) },
    { key: 'child', icon: 'folder-plus', label: '新建子文件夹', n: Number(path.value.length < 5), run: () => editFolder('new') },
    { key: 'rename', icon: 'folder-pen', label: '重命名', n, run: () => editFolder('rename') },
    { key: 'move', icon: 'folder-input', label: '移动文件夹', n, run: () => {
      moving.value = true
      parent.value = node.parentId
      folderEdit.value = ''
    } },
    { key: 'copy', icon: 'copy', label: '复制文件夹', n: 1, run: async () => {
      const result = await update({ op: 'copyFolder', library: 'assets', id: node.id })
      if (result) folder.value = result.id
    } },
    { key: 'preset', icon: 'settings', label: '默认棋子属性', n, run: () => { template.value = { folder: node } } },
    { key: 'delete', icon: 'trash-2', label: '删除空文件夹', danger: true, n: Number(canDeleteFolder.value), run: deleteFolder },
  ]
})
function folderMenu(e: MouseEvent, id: string) {
  if (!folderTools.value || maps.value || progress.value) return
  folder.value = id
  openMenu(e.clientX, e.clientY, [])
}
function hint(a: Action, n: number) {
  return a.n && a.n < n ? `${a.label}（可操作 ${a.n}/${n}）` : a.label
}
function run(key: string) {
  const a = barActions.value.find((x) => x.key === key)
  if (a?.n) a.run()
}
// Pointer handling: click opens, modifiers or selection mode pick, long press starts picking on touch.
let press = 0,
  suppress = false,
  lastPointer = ''
function pressStart(a: Asset, e: PointerEvent) {
  lastPointer = e.pointerType
  clearTimeout(press)
  if (e.pointerType !== 'touch' || !state.value?.canEdit) return
  press = window.setTimeout(() => {
    selectMode.value = true
    if (!has(a.id)) toggle(a.id)
    suppress = true
    navigator.vibrate?.(12)
  }, 480)
}
const pressEnd = () => clearTimeout(press)
function click(a: Asset, e: MouseEvent) {
  if (suppress) {
    suppress = false
    return
  }
  if (renaming.value === a.id) return
  if (e.shiftKey) return range(a.id, e.ctrlKey || e.metaKey)
  if (e.ctrlKey || e.metaKey || selecting.value) return toggle(a.id)
  if (maps.value) {
    if (state.value!.board.id !== a.id) void switchTo(a.id)
  } else emit('spawn', [a.id])
}
function openMenu(x: number, y: number, ids: string[]) {
  menu.value = {
    x: Math.max(4, Math.min(x, innerWidth - 300)),
    y: Math.max(4, Math.min(y, innerHeight - 48)),
    ids,
  }
  window.addEventListener('pointerdown', outside, true)
}
function closeMenu() {
  menu.value = undefined
  window.removeEventListener('pointerdown', outside, true)
}
function outside(e: PointerEvent) {
  if (!(e.target as Element).closest?.('.library-menu')) closeMenu()
}
// The menu acts on the whole selection when opened on a selected tile, otherwise on that tile alone.
function context(a: Asset, e: MouseEvent) {
  if (lastPointer === 'touch') return
  openMenu(e.clientX, e.clientY, has(a.id) ? [...picked.value] : [a.id])
}
function more(a: Asset, e: MouseEvent) {
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
  openMenu(r.left, r.bottom + 4, has(a.id) ? [...picked.value] : [a.id])
}
function menuRun(a: Action) {
  closeMenu()
  a.run()
}
function marqueeStart(e: PointerEvent) {
  if (e.button !== 0 || e.pointerType === 'touch' || (e.target as Element).closest('article')) return
  const g = gallery.value!
  const box = g.getBoundingClientRect()
  const add = e.ctrlKey || e.metaKey || e.shiftKey
  const base = add ? [...picked.value] : []
  const x0 = e.clientX,
    y0 = e.clientY
  const tiles = Array.from(g.querySelectorAll<HTMLElement>('article[data-id]'))
  let moved = false
  const move = (ev: PointerEvent) => {
    if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return
    moved = true
    const l = Math.min(x0, ev.clientX),
      t = Math.min(y0, ev.clientY),
      r = Math.max(x0, ev.clientX),
      b = Math.max(y0, ev.clientY)
    marquee.value = { left: l - box.left + g.scrollLeft, top: t - box.top + g.scrollTop, width: r - l, height: b - t }
    const hit = tiles.filter((el) => {
      const q = el.getBoundingClientRect()
      return q.left < r && q.right > l && q.top < b && q.bottom > t
    })
    pick([...base, ...hit.map((el) => el.dataset.id!)])
  }
  const up = () => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
    window.removeEventListener('pointercancel', up)
    marquee.value = undefined
    if (!moved && !add) pick([])
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
  window.addEventListener('pointercancel', up)
}
const draggable = (a: Asset) => !touch && renaming.value !== a.id && (!maps.value || manageable(a))
function drag(a: Asset, e: DragEvent) {
  const ids = has(a.id) ? [...picked.value] : [a.id]
  if (!maps.value) {
    draggingTokens.value = true
    emit('dragTokens', ids)
  }
  e.dataTransfer?.setData('text/plain', a.id)
  e.dataTransfer?.setData(libraryDrag, JSON.stringify(ids))
  if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copyMove'
}
function dragFolder(id: string, e: DragEvent) {
  draggingTokens.value = true
  e.dataTransfer?.setData(folderDrag, id)
  emit('dragTokens', [], id)
}
function folderOver(e: DragEvent, name: string) {
  if (!writable.value || !e.dataTransfer?.types.some(t => t === libraryDrag || t === folderDrag)) return
  e.preventDefault()
  dropFolder.value = name
}
async function dropOn(e: DragEvent, name: string) {
  dropFolder.value = undefined
  const id = e.dataTransfer?.getData(folderDrag)
  if (id) return moveFolder(id, name)
  if (!name) return
  let ids: string[] = []
  try {
    ids = JSON.parse(e.dataTransfer?.getData(libraryDrag) || '[]')
  } catch {}
  const items = byIds(ids).filter((a) => location(a) !== name)
  if (!items.length) return
  formIds.value = []
  const allowed = items.filter(manageable)
  const names = new Map(items.map((a) => [a.id, a.name]))
  const local = items.filter((a) => !allowed.includes(a)).map((a) => ({ id: a.id, code: 'PERMISSION_DENIED' }))
  const r = allowed.length ? await batch('move', allowed.map((a) => a.id), { folderId: name }) : undefined
  summarize('移动', r?.done.length || 0, [...local, ...(r?.skipped || [])], names)
}
function key(e: KeyboardEvent) {
  if ((e.target as HTMLElement).closest('input, select, textarea')) return
  const mod = e.ctrlKey || e.metaKey
  if (mod && e.key.toLowerCase() === 'a') {
    if (state.value?.canEdit) all()
  } else if (e.key === 'Escape') {
    if (menu.value) closeMenu()
    else if (form.value) form.value = ''
    else if (selecting.value) clear()
    else return
  } else if (e.key === 'Delete' || e.key === 'Backspace') {
    if (picked.value.length) run('delete')
  } else if (e.key === 'F2') {
    run('rename')
  } else return
  e.preventDefault()
  e.stopPropagation()
}
async function exportMap(id: string) {
  if (progress.value) return
  progress.value = '导出中'
  try {
    const result = await props.api.call({ op: 'exportMap', id })
    await downloadMap(result.board, result.walls)
  } catch (e: any) {
    props.api.tell(`地图导出失败：${e.message || e}`)
  } finally {
    progress.value = ''
  }
}
async function add(files?: FileList | null) {
  dragging.value = false
  if (!input.value || !files?.length || progress.value || !writable.value) return
  const map = maps.value
  const destination = current.value?.name || folder.value || '我的上传'
  const folderId = current.value?.id
  const queue = Array.from(files)
  const compress = autoCompress.value
  let before = 0, after = 0
  const failed: string[] = []
  const owner = state.value!.uid
  input.value.value = report.value = ''
  try {
    for (const [i, file] of queue.entries()) {
      if (!writable.value || state.value?.uid !== owner) return
      const count = `${i + 1}/${queue.length}`
      progress.value = `读取 ${count}`
      try {
        const dd = map && /\.(dd2vtt|df2vtt|uvtt)$/i.test(file.name) ? await readMapFile(file) : undefined
        const image = dd?.image || file
        if (!/^image\/(png|jpeg|webp|gif)$/.test(image.type)) throw Error('不支持的图片格式')
        const { file: ready, width, height } = await prepareImage(image, map, compress, () => {
          progress.value = `压缩 ${count}`
        })
        if (!writable.value || state.value?.uid !== owner) return
        const geometry = dd ? mapGeometry(dd.data, { width, height }) : { grid: defaultGrid }
        progress.value = `上传 ${count}`
        const result = await upload(ready)
        let thumbUrl: string | undefined
        if (map) {
          const thumbFile = await createThumbnail(ready)
          if (thumbFile) {
            try {
              thumbUrl = (await upload(thumbFile)).url
            } catch {
              // Thumbnail upload is best-effort; fallback uses server /thumb or original URL.
            }
          }
        }
        if (!writable.value || state.value?.uid !== owner) return
        const item = await props.api.call({
          op: map ? 'map' : 'asset', url: result.url,
          ...(thumbUrl ? { thumbUrl } : {}),
          name: (file.name.replace(/\.[^.]+$/, '').trim() || file.name).slice(0, 64),
          folder: destination, folderId, width, height, ...geometry,
        })
        before += image.size
        after += ready.size
        if (map && queue.length === 1) await switchTo(item.id)
      } catch (e: any) {
        failed.push(`${file.name}：${e.message || e}`)
      }
    }
    if (failed.length || after < before) {
      const size = (n: number) => n >= 1048576 ? `${(n / 1048576).toFixed(2)} MiB` : `${Math.ceil(n / 1024)} KiB`
      const text = failed.length ? `${failed.length}/${queue.length} 上传失败，${failed[0]}`
        : `已上传 ${queue.length} 张，${size(before)} → ${size(after)}，节省 ${Math.round(100 * (before - after) / before)}%`
      if (input.value) notify(text, failed.length ? 'error' : 'ok')
      else props.api.tell(text)
    }
  } finally {
    progress.value = ''
    await props.api.refresh()
  }
}
function editFolder(kind: 'new' | 'rename') {
  moving.value = false
  form.value = ''
  folderEdit.value = kind
  folderName.value = kind === 'rename' ? current.value?.name || folder.value : ''
  nextTick(() => folderInput.value?.focus())
}
async function saveFolder() {
  const value = folderName.value.trim()
  if (!value) return
  const r = folderEdit.value === 'rename'
    ? value === (current.value?.name || folder.value) || (await update({ op: 'renameFolder', library: library.value, id: current.value?.id, from: folder.value, to: value }))
    : await update({ op: 'createFolder', library: library.value, parentId: current.value?.id, name: value })
  if (r) {
    folder.value = r.id || folder.value
    query.value = folderEdit.value = ''
  }
}
async function deleteFolder() {
  const up = current.value?.parentId || ''
  if (await update({ op: 'deleteFolder', library: library.value, id: current.value?.id, name: folder.value })) folder.value = up
}
</script>
<template>
  <section v-if="state" class="float library" :class="{ dragging, draggingTokens }" @keydown="key"
    @dragend="draggingTokens = false; dropFolder = undefined; emit('endDrag')"
    @dragover.prevent="dragging = !!writable && !!$event.dataTransfer?.types.includes('Files')"
    @dragleave="!($event.currentTarget as HTMLElement).contains($event.relatedTarget as Node) && (dragging = false)"
    @drop.prevent.stop="add($event.dataTransfer?.files)">
    <div class="row">
      <button v-if="state.gm" :disabled="!!progress" :class="{ active: maps }" @click="emit('tab', 'maps')">
        <Icon name="map" />地图
      </button>
      <button :disabled="!!progress" :class="{ active: tab === 'assets' }" @click="emit('tab', 'assets')">
        <Icon name="users" />棋子
      </button>
      <button :disabled="!!progress" :class="{ active: tab === 'favorites' }" @click="emit('tab', 'favorites')">
        <Icon name="star" />收藏
      </button>
      <span class="grow" />
      <button v-if="state.canEdit" :class="{ active: selecting }" :aria-pressed="selecting"
        title="多选：Ctrl/Cmd 点选、Shift 连选、拖动框选" @click="toggleMode">
        <Icon name="square-check" />多选
      </button>
      <input
        type="file"
        hidden
        ref="input"
        :accept="'image/png,image/webp,image/jpeg,image/gif' + (maps ? ',.dd2vtt,.df2vtt,.uvtt' : '')"
        multiple
        @change="add(input?.files)"
      />
      <button v-if="writable" :disabled="!!progress" class="primary" :title="maps ? '上传地图图片或 DD2VTT' : '上传图片'" @click="input?.click()">
        <Icon name="upload" />{{ progress || '上传' }}
      </button>
      <button title="关闭素材库" @click="emit('close')"><Icon name="x" /></button>
    </div>
    <div class="row">
      <Icon name="search" /><input v-model="query" placeholder="搜索" aria-label="搜索素材" />
      <label v-if="writable" class="row" title="上传时自动压缩为 WebP（本次会话）">
        <input v-model="autoCompress" type="checkbox" :disabled="!!progress" />自动压缩
      </label>
      <select v-model="folder" class="narrow" aria-label="素材文件夹" :disabled="!!progress">
        <option value="">全部文件夹</option>
        <option v-for="f in folderList" :key="f.id" :value="f.id">{{ f.title }}</option>
      </select>
      <template v-if="folderTools">
        <button class="narrow" :title="current ? '新建子文件夹' : '新建文件夹'" :disabled="!!progress || path.length >= 5" @click="editFolder('new')"><Icon name="folder-plus" /></button>
        <button v-if="canRenameFolder" class="narrow" title="重命名文件夹" @click="editFolder('rename')"><Icon name="folder-pen" /></button>
      </template>
    </div>
    <div v-if="current" class="row path">
      <button title="上一级" @click="folder = current.parentId"><Icon name="chevron-left" /></button>
      <div class="row grow crumbs">
        <button v-for="f in path" :key="f.id" :title="f.name" @click="folder = f.id">{{ f.name }}</button>
      </div>
      <template v-if="canRenameFolder">
        <button title="移动文件夹" @click="moving = !moving; parent = current.parentId; folderEdit = ''"><Icon name="folder-input" /></button>
        <button class="narrow danger" title="删除空文件夹" :disabled="!canDeleteFolder" @click="deleteFolder"><Icon name="trash-2" /></button>
        <button v-if="!maps" title="默认棋子属性" :class="{ active: !!current.preset }" @click="template = { folder: current }"><Icon name="settings" /></button>
      </template>
      <button v-if="folderTools && !maps" title="文件夹操作" @click="folderMenu($event, folder)"><Icon name="ellipsis-vertical" /></button>
    </div>
    <form v-if="moving && current" class="row" @submit.prevent="moveFolder(folder, parent)" @keydown.esc.stop.prevent="moving = false">
      <select v-model="parent" aria-label="上级文件夹">
        <option value="">{{ maps ? '地图库' : '棋子库' }}根目录</option>
        <option v-for="f in folderList" :key="f.id" :value="f.id"
          :disabled="ancestors(tree, f.id).some(n => n.id === folder) || f.depth >= 4">{{ f.title }}</option>
      </select>
      <button class="primary">移动</button>
      <button type="button" @click="moving = false">取消</button>
    </form>
    <form v-if="folderEdit" class="row" @submit.prevent="saveFolder" @keydown.esc.stop.prevent="folderEdit = ''">
      <input ref="folderInput" v-model="folderName" aria-label="文件夹名称" placeholder="文件夹名称" maxlength="64" required />
      <button class="primary" :disabled="!folderName.trim()">{{ folderEdit === 'new' ? '创建' : '重命名' }}</button>
      <button type="button" @click="folderEdit = ''">取消</button>
    </form>
    <div v-if="report" class="row upload-report" :class="tone === 'ok' ? 'ok' : 'danger'" role="status">
      <span>{{ report }}</span>
      <button title="关闭提示" @click="report = ''"><Icon name="x" /></button>
    </div>
    <LibraryForm v-if="form" :key="form + formIds.join()" :kind="form" :items="formItems"
      :skipped="formIds.length - formItems.length" :folders="folders" :paths="folderList" :folder="folder" :maps="maps"
      @cancel="form = ''" @submit="submitForm" />
    <div class="library-body">
      <nav class="folders" aria-label="文件夹">
        <button :class="{ active: !folder, target: dropFolder === '' }" @click="folder = ''"
          @dragover="folderOver($event, '')" @dragleave="dropFolder = undefined" @drop.prevent.stop="dropOn($event, '')">
          <span class="grow">全部</span><small>{{ tabEntries.length }}</small>
        </button>
        <div v-for="f in folderList" v-show="f.visible" :key="f.id" class="row branch"
          :style="{ paddingLeft: f.depth * 10 + 'px' }" @contextmenu.prevent="folderMenu($event, f.id)"
          :class="{ target: dropFolder === f.id }" @dragover="folderOver($event, f.id)"
          @dragleave="dropFolder === f.id && (dropFolder = undefined)" @drop.prevent.stop="dropOn($event, f.id)">
          <button v-if="f.children" :title="collapsed.has(f.id) ? '展开' : '收起'" :aria-expanded="!collapsed.has(f.id)"
            @click="collapsed.has(f.id) ? collapsed.delete(f.id) : collapsed.add(f.id)">
            <Icon :name="collapsed.has(f.id) ? 'chevron-right' : 'chevron-down'" :size="14" />
          </button>
          <button class="grow" :title="f.title" :class="{ active: folder === f.id }"
            :draggable="!touch && folderTools && !maps"
            @dragstart="dragFolder(f.id, $event)" @click="folder = f.id"
            @dblclick="canRenameFolder && editFolder('rename')">
            <Icon :name="f.preset ? 'settings' : 'folder'" :size="14" /><span class="grow">{{ f.name }}</span><small>{{ f.count }}</small>
          </button>
        </div>
      </nav>
      <div ref="gallery" class="gallery" :class="{ selecting }" @pointerdown="marqueeStart">
        <template v-for="(a, index) in filtered" :key="a.id">
          <div v-if="maps && index === mapPreviewLimit" class="gallery-divider" @pointerdown.stop>
            <span v-if="expandAllMaps">已展开全部 {{ filtered.length }} 张地图</span>
            <span v-else>其余 {{ filtered.length - mapPreviewLimit }} 张地图仅显示名称</span>
            <button type="button" @click="expandAllMaps = !expandAllMaps">
              {{ expandAllMaps ? `仅加载前 ${mapPreviewLimit} 张` : '加载全部缩略图' }}
            </button>
          </div>
          <article :data-id="a.id" :class="{ picked: has(a.id), 'name-only': !showThumb(index) }">
            <button v-if="state.canEdit" type="button" class="check" :aria-pressed="has(a.id)"
              :title="has(a.id) ? '取消选择' : '选择'" @click="toggle(a.id)">
              <Icon :name="has(a.id) ? 'square-check' : 'square'" :size="16" />
            </button>
            <button
              class="tile"
              :class="{ current: maps && state.board.id === a.id }"
              :draggable="draggable(a)"
              @dragstart="drag(a, $event)"
              @click="click(a, $event)"
              @contextmenu.prevent="context(a, $event)"
              @pointerdown="pressStart(a, $event)"
              @pointerup="pressEnd"
              @pointercancel="pressEnd"
              @pointerleave="pressEnd"
            >
              <img v-if="showThumb(index)" :src="thumbSrc(a)" :class="{ land: maps }" :alt="a.name"
                draggable="false" loading="lazy" decoding="async" @error="onThumbError(a)" />
              <Icon v-else name="map" :size="15" />
              <span v-if="renaming !== a.id">{{ a.name }}</span>
            </button>
            <form v-if="renaming === a.id" class="rename" @submit.prevent="saveRename(a)"
              @keydown.esc.stop.prevent="renaming = ''">
              <input v-model="renameValue" maxlength="64" required aria-label="名称" @blur="saveRename(a)" />
            </form>
            <div class="row mini">
              <button
                v-if="!maps"
                title="收藏"
                :class="{ gold: state.favorites.includes(a.id) }"
                @click="update({ op: 'favorite', id: a.id })"
              >
                <Icon name="star" :size="14" />
              </button>
              <button v-if="writable" title="复制" @click="copy([a])"><Icon name="copy" :size="14" /></button>
              <button v-if="state.canEdit" title="更多操作" @click="more(a, $event)"><Icon name="ellipsis-vertical" :size="14" /></button>
            </div>
          </article>
        </template>
        <div v-if="marquee" class="marquee" :style="{
          left: marquee.left + 'px', top: marquee.top + 'px', width: marquee.width + 'px', height: marquee.height + 'px',
        }" />
        <span v-if="!filtered.length" class="muted">暂无素材</span>
      </div>
    </div>
    <div v-if="writable" class="row folder-tools" :class="{ 'maps-only': maps }">
      <template v-if="folderTools">
        <button :title="current ? '新建子文件夹' : '新建文件夹'" :disabled="!!progress || path.length >= 5" @click="editFolder('new')"><Icon name="folder-plus" :size="15" /></button>
        <button title="重命名文件夹" :disabled="!canRenameFolder" @click="editFolder('rename')"><Icon name="folder-pen" :size="15" /></button>
        <button title="删除空文件夹" class="danger" :disabled="!canDeleteFolder" @click="deleteFolder"><Icon name="trash-2" :size="15" /></button>
      </template>
      <button v-if="!maps && current && folderTools" title="放置全部棋子" :disabled="!inFolder.length" @click="emit('spawn', [], current.id)">
        <Icon name="map-pin" :size="16" />
      </button>
      <label v-if="!maps" class="numbering" :class="{ enabled: numbering !== 'off' }"
        :title="`相同Token自动编号：${numbering === 'off' ? '关闭' : numbering === 'number' ? '数字' : '字母'}`">
        <Icon :name="numbering === 'letter' ? 'type' : 'list-ordered'" :size="17" />
        <select aria-label="相同Token自动编号" :value="numbering"
          @change="emit('numbering', ($event.target as HTMLSelectElement).value as Numbering)">
          <option value="off">关闭</option><option value="number">数字 1, 2, 3</option><option value="letter">字母 A, B, C</option>
        </select>
      </label>
    </div>
    <div v-if="selecting" class="row selection-bar">
      <strong>已选 {{ picked.length }}</strong>
      <button title="全选当前列表 (Ctrl/Cmd+A)" @click="all"><Icon name="list-checks" :size="16" /></button>
      <span v-if="!picked.length" class="muted grow">点击卡片选择，Shift 连选，拖动空白处框选</span>
      <span v-else class="grow" />
      <button v-for="act in barActions" :key="act.key" :disabled="!act.n" :class="{ danger: act.danger }"
        :title="hint(act, picked.length)" :aria-label="act.label" @click="act.run()">
        <Icon :name="act.icon" :size="16" />
      </button>
      <button title="取消选择 (Esc)" @click="clear"><Icon name="x" /></button>
    </div>
    <Teleport to="body">
      <div v-if="menu" class="float row library-menu" role="menu" :style="{ left: menu.x + 'px', top: menu.y + 'px' }"
        @keydown.esc.stop="closeMenu" @contextmenu.prevent>
        <small v-if="menu.ids.length > 1" class="count">{{ menu.ids.length }}</small>
        <button v-for="act in menuActions" :key="act.key" role="menuitem" :disabled="!act.n"
          :class="{ danger: act.danger }" :title="hint(act, menu.ids.length)" :aria-label="act.label" @click="menuRun(act)">
          <Icon :name="act.icon" :size="16" />
        </button>
      </div>
    </Teleport>
    <TokenTemplate v-if="template && writable" :api="api" v-bind="template" @close="template = undefined" />
  </section>
</template>
<style scoped>
.library {
  max-height: min(500px, calc(100% - 104px));
  overflow: hidden;
}
.library .ok {
  color: var(--mint);
}
/* Keep directory drop targets available while freeing the rest of the map. */
.library.draggingTokens {
  pointer-events: none;
  background: transparent;
  border-color: transparent;
  box-shadow: none;
}
.draggingTokens > :not(.library-body), .draggingTokens .gallery { opacity: 0; }
.draggingTokens .folders { pointer-events: auto; background: #171d1cf5; border-radius: 6px; }
.library-body {
  display: flex;
  gap: 8px;
  flex: 1;
  min-height: 0;
}
.folders {
  display: flex;
  flex-direction: column;
  gap: 1px;
  width: 150px;
  flex: none;
  overflow: auto;
  border-right: 1px solid var(--line);
  padding-right: 6px;
}
.folders > button {
  justify-content: flex-start;
  gap: 6px;
  padding: 4px 8px;
  min-height: 28px;
  text-align: left;
}
.folders small {
  font-variant-numeric: tabular-nums;
}
.branch, .path, .crumbs { gap: 0; }
.branch button, .path button { padding: 4px; min-height: 28px; }
.branch .grow, .crumbs { flex: 1; min-width: 0; }
.branch span, .crumbs button { text-align: left; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.crumbs button { display: block; flex: 0 1 auto; }
.crumbs button + button::before { content: '/ '; color: #a5b8b4; }
.crumbs button:last-child { color: var(--mint); }
.folders .target {
  outline: 2px dashed var(--mint);
  outline-offset: -2px;
}
.folder-tools {
  justify-content: flex-start;
  gap: 0;
  border-top: 1px solid var(--line);
  padding-top: 4px;
}
.numbering { position: relative; width: 32px; justify-content: center; border-radius: 5px; }
.numbering.enabled { background: #72edc820; color: var(--mint); }
.numbering:hover, .numbering:focus-within { outline: 1px solid var(--mint); }
.numbering select { position: absolute; inset: 0; max-width: none; height: 100%; opacity: 0; cursor: pointer; }
.folder-tools button {
  padding: 4px 7px;
  min-height: 26px;
}
.narrow {
  display: none;
}
/* The bottom padding keeps empty space to start a box selection even in a full folder. */
.gallery {
  position: relative;
  flex: 1;
  align-content: start;
  min-height: 120px;
  padding-bottom: 28px;
}
.gallery article {
  position: relative;
  border-radius: 6px;
}
.gallery article.picked {
  background: #79dfbf1c;
  box-shadow: inset 0 0 0 1px #79dfbf8c;
}
.gallery-divider {
  grid-column: 1 / -1;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 4px;
  padding: 4px 6px;
  border-top: 1px solid var(--line);
  color: #a5b8b4;
  font-size: 12px;
}
.gallery-divider button {
  padding: 2px 8px;
  min-height: 24px;
  font-size: 12px;
  color: var(--mint);
}
.gallery article.name-only {
  grid-column: 1 / -1;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 1px 4px;
}
.gallery article.name-only .check {
  position: static;
  flex: none;
  background: transparent;
}
.gallery article.name-only .tile {
  flex: 1;
  min-width: 0;
  flex-direction: row;
  justify-content: flex-start;
  padding: 4px 6px;
  min-height: 28px;
  text-align: left;
}
.gallery article.name-only .rename {
  flex: 1;
  min-width: 0;
  padding: 0;
}
.gallery article.name-only .rename input {
  text-align: left;
}
.gallery article.name-only .mini {
  flex: none;
}
.check {
  position: absolute;
  z-index: 1;
  top: 4px;
  left: 4px;
  padding: 2px;
  min-height: 0;
  border-radius: 4px;
  background: #101615cc;
  opacity: 0;
}
.gallery article:hover .check,
.check:focus-visible,
.selecting .check,
.picked .check {
  opacity: 1;
}
.picked .check {
  color: var(--mint);
}
.rename {
  padding: 0 4px 2px;
}
.rename input {
  min-height: 26px;
  text-align: center;
}
.marquee {
  position: absolute;
  z-index: 2;
  pointer-events: none;
  border: 1px solid var(--mint);
  background: #79dfbf22;
}
.selection-bar {
  flex-wrap: wrap;
  justify-content: flex-start;
  gap: 2px;
  border-top: 1px solid var(--line);
  padding-top: 8px;
}
.selection-bar strong {
  margin-right: 4px;
  font-variant-numeric: tabular-nums;
}
.selection-bar button {
  padding: 6px 7px;
}
.library-menu {
  z-index: 20;
  gap: 1px;
  max-width: calc(100vw - 8px);
  flex-wrap: wrap;
}
.library-menu .count {
  padding: 0 6px 0 4px;
  font-variant-numeric: tabular-nums;
  border-right: 1px solid var(--line);
  margin-right: 2px;
}
.library-menu button {
  padding: 6px 7px;
}
@media (max-width: 640px) {
  .folder-tools > button:not(:last-of-type), .maps-only, .folder-tools > button.danger { display: none; }
  .folders {
    display: none;
  }
  .narrow {
    display: inline-flex;
  }
  select.narrow {
    display: block;
  }
}
</style>
