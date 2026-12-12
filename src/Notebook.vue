<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, shallowReactive, watch } from 'vue'
import Icon from './Icon.vue'
import { render } from './markdown'
import { NOTE_LIMIT, noteBytes, notePage, type NoteDoc, type NotePage } from './noteSync'
import { transformIndex, type Op } from './ot'
import type { connection } from './connection'

const props = defineProps<{ api: ReturnType<typeof connection>; gm: boolean; uid: string }>()
const emit = defineEmits<{ offset: [px: number] }>()
const api = props.api

type Prefs = { bg: string; color: string; opacity: number; size: number; width: number; open: boolean }
const defaults = (): Prefs => ({ bg: '#171d1c', color: '#e8efed', opacity: 0.94, size: 14, width: 360, open: false })
const prefs = reactive(defaults())
let prefsReady = false,
  prefsTimer = 0
watch(prefs, () => {
  if (!prefsReady) return
  clearTimeout(prefsTimer)
  prefsTimer = window.setTimeout(() => {
    api.notes({ op: 'savePrefs', prefs }).catch((e: any) => api.tell(e))
  }, 600)
})

const tabs = computed(() =>
  [
    { id: 'pl' as const, label: 'PL', icon: 'users', tip: 'PL 区：本频道成员共享，可多人同时编辑' },
    { id: 'gm' as const, label: 'GM', icon: 'crown', tip: 'GM 区：仅本频道 GM 可见' },
    { id: 'me' as const, label: '私密', icon: 'lock', tip: '私密区：只有自己可见' },
  ].filter((t) => t.id !== 'gm' || props.gm),
)
const tab = ref<NoteDoc>('pl')
const mode = ref<'edit' | 'split' | 'preview'>('edit')
const settings = ref(false)
const area = ref<HTMLTextAreaElement>()
let composing = false

const pages = shallowReactive({} as Partial<Record<NoteDoc, NotePage>>)
const seen = reactive({ pl: 0, gm: 0, me: 0 })
const heard = reactive({ pl: 0, gm: 0, me: 0 })
function pageFor(doc: NoteDoc) {
  if (!pages[doc])
    pages[doc] = notePage(doc, api.notes, {
      remote: (op) => doc === tab.value && follow(op),
      error: (e) => api.tell(e),
      composing: () => composing,
    })
  return pages[doc]!
}
const page = computed(() => pageFor(tab.value))
const doc = computed(() => page.value.state)
const writable = computed(() => doc.value.loaded && doc.value.canEdit)
const view = computed(() => (writable.value ? mode.value : 'preview'))
const html = computed(() => (view.value === 'edit' ? '' : render(doc.value.text)))
const unread = (id: NoteDoc) => Math.max(heard[id], pages[id]?.state.latest ?? 0) > seen[id] && !(prefs.open && tab.value === id)
const anyUnread = computed(() => tabs.value.some((t) => unread(t.id)))
watch(
  () => [prefs.open, tab.value, doc.value.rev] as const,
  ([open, id, rev]) => {
    if (open) seen[id] = Math.max(seen[id], rev, heard[id])
  },
)

// Keep the caret where it was when someone else's edit lands around it.
function follow(op: Op) {
  const el = area.value
  if (!el) return
  const focused = document.activeElement === el
  const start = transformIndex(op, el.selectionStart),
    end = transformIndex(op, el.selectionEnd),
    top = el.scrollTop
  el.value = doc.value.text
  if (focused) el.setSelectionRange(start, end)
  el.scrollTop = top
}
function onInput() {
  if (composing || !area.value) return
  page.value.edit(area.value.value)
}
function compositionEnd() {
  composing = false
  onInput()
  void page.value.sync()
}

// ---- formatting ----
function replace(start: number, end: number, text: string, selStart: number, selEnd = selStart) {
  const el = area.value
  if (!el || !writable.value) return
  const v = el.value
  const expected = v.slice(0, start) + text + v.slice(end)
  el.focus()
  el.setSelectionRange(start, end)
  // execCommand keeps the browser's own undo history; fall back when it is unavailable.
  try {
    if (start !== end || text) document.execCommand(text ? 'insertText' : 'delete', false, text)
  } catch {}
  if (el.value !== expected) {
    el.value = expected
    onInput()
  }
  el.setSelectionRange(selStart, selEnd)
}
function wrap(before: string, after = before, placeholder = '文字') {
  const el = area.value
  if (!el) return
  const { selectionStart: s, selectionEnd: e, value: v } = el
  const sel = v.slice(s, e)
  if (v.slice(s - before.length, s) === before && v.slice(e, e + after.length) === after)
    replace(s - before.length, e + after.length, sel, s - before.length, e - before.length)
  else if (sel.length >= before.length + after.length && sel.startsWith(before) && sel.endsWith(after)) {
    const inner = sel.slice(before.length, sel.length - after.length)
    replace(s, e, inner, s, s + inner.length)
  } else {
    const inner = sel || placeholder
    replace(s, e, before + inner + after, s + before.length, s + before.length + inner.length)
  }
}
function lines(fn: (lines: string[]) => string[]) {
  const el = area.value
  if (!el) return
  const { selectionStart: s, selectionEnd: e, value: v } = el
  const from = v.lastIndexOf('\n', s - 1) + 1
  let to = v.indexOf('\n', e > s && v[e - 1] === '\n' ? e - 1 : e)
  if (to < 0) to = v.length
  const next = fn(v.slice(from, to).split('\n')).join('\n')
  if (s === e && !next.includes('\n')) replace(from, to, next, from + next.length)
  else replace(from, to, next, from, from + next.length)
}
const MARKER = /^(\s*)(?:[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+|>\s?)/
function prefix(test: RegExp, make: (i: number) => string) {
  lines((ls) => {
    const on = ls.some((l) => l.trim()) && ls.every((l) => !l.trim() || test.test(l))
    let n = 0
    return ls.map((l) => {
      if (!l.trim() && ls.length > 1) return l
      const body = l.replace(MARKER, '$1')
      if (on) return body
      const indent = body.match(/^\s*/)![0]
      return indent + make(n++) + body.slice(indent.length)
    })
  })
}
function heading() {
  lines((ls) =>
    ls.map((l) => {
      const level = l.match(/^(#{1,6})\s+/)?.[1].length ?? 0
      const body = l.replace(/^#{1,6}\s+/, '')
      return level >= 3 ? body : '#'.repeat(level + 1) + ' ' + body
    }),
  )
}
function link() {
  const el = area.value
  if (!el) return
  const { selectionStart: s, selectionEnd: e, value: v } = el
  const sel = v.slice(s, e)
  if (/^https?:\/\/\S+$/.test(sel)) replace(s, e, `[链接](${sel})`, s + 1, s + 3)
  else {
    const text = `[${sel || '链接'}](https://)`
    replace(s, e, text, s + text.length - 9, s + text.length - 1)
  }
}
function code() {
  const el = area.value
  if (!el) return
  if (el.value.slice(el.selectionStart, el.selectionEnd).includes('\n'))
    lines((ls) => (ls[0].startsWith('```') && ls[ls.length - 1].startsWith('```') && ls.length > 1 ? ls.slice(1, -1) : ['```', ...ls, '```']))
  else wrap('`', '`', '代码')
}
function block(text: string, select?: [number, number]) {
  const el = area.value
  if (!el) return
  const v = el.value
  let at = v.indexOf('\n', el.selectionEnd)
  if (at < 0) at = v.length
  const lead = at === 0 || v.slice(0, at).endsWith('\n\n') ? '' : v[at - 1] === '\n' ? '\n' : '\n\n'
  const insert = lead + text
  const base = at + lead.length
  replace(at, at, insert, select ? base + select[0] : at + insert.length, select ? base + select[1] : undefined)
}
const ink = reactive({ color: '#e5484d', bg: '#ffd84d' })
function paint(kind: 'color' | 'bg') {
  const el = area.value
  if (!el) return
  const hex = ink[kind]
  const { selectionStart: s, selectionEnd: e, value: v } = el
  const sel = v.slice(s, e)
  const span = sel.match(/^\[([^\]]+)\]\{([^}]*)\}$/)
  if (span) {
    const attrs = new Map<string, string>()
    for (const [, k, val] of span[2].matchAll(/(color|bg)\s*=\s*(#[0-9a-fA-F]+)/g)) attrs.set(k, val)
    if (attrs.get(kind)?.toLowerCase() === hex.toLowerCase()) attrs.delete(kind)
    else attrs.set(kind, hex)
    const text = attrs.size ? `[${span[1]}]{${[...attrs].map(([k, val]) => `${k}=${val}`).join(' ')}}` : span[1]
    replace(s, e, text, s, s + text.length)
  } else {
    const inner = sel || '文字'
    const text = `[${inner}]{${kind}=${hex}}`
    replace(s, e, text, s + 1, s + 1 + inner.length)
  }
}
function pick(kind: 'color' | 'bg', e: Event) {
  ink[kind] = (e.target as HTMLInputElement).value
  paint(kind)
}
const LIST = /^(\s*)([-*+]\s+\[[ xX]\]\s+|[-*+]\s+|(\d+)([.)])\s+)(.*)$/
function keys(e: KeyboardEvent) {
  const el = e.target as HTMLTextAreaElement
  if (e.isComposing || composing || !writable.value) return
  const mod = e.ctrlKey || e.metaKey
  if (mod && !e.shiftKey && !e.altKey && ['b', 'i', 'k'].includes(e.key.toLowerCase())) {
    e.preventDefault()
    const k = e.key.toLowerCase()
    if (k === 'b') wrap('**')
    else if (k === 'i') wrap('*')
    else link()
    return
  }
  const { selectionStart: s, selectionEnd: end, value: v } = el
  const from = v.lastIndexOf('\n', s - 1) + 1
  let to = v.indexOf('\n', s)
  if (to < 0) to = v.length
  const line = v.slice(from, to)
  const m = line.match(LIST)
  if (e.key === 'Tab' && !mod && (m || v.slice(s, end).includes('\n'))) {
    e.preventDefault()
    lines((ls) => ls.map((l) => (e.shiftKey ? l.replace(/^( {1,2}|\t)/, '') : '  ' + l)))
    return
  }
  // Continue a list on Enter; an empty item ends it.
  if (e.key === 'Enter' && !e.shiftKey && !mod && m && s === end && s >= from + m[1].length + m[2].length) {
    e.preventDefault()
    if (!m[5].trim()) return replace(from, to, '', from)
    const marker = m[3] ? `${Number(m[3]) + 1}${m[4]} ` : /\[[ xX]\]/.test(m[2]) ? '- [ ] ' : m[2]
    const text = '\n' + m[1] + marker
    replace(s, s, text, s + text.length)
  }
}
function toggleTask(e: MouseEvent) {
  const box = e.target as HTMLInputElement
  if (box.tagName !== 'INPUT' || !box.dataset.line) return
  e.preventDefault()
  if (!writable.value) return
  const ls = doc.value.text.split('\n')
  const n = Number(box.dataset.line)
  ls[n] = ls[n].replace(/^(\s*[-*+]\s+)\[([ xX])\]/, (_, lead, mark) => `${lead}[${mark === ' ' ? 'x' : ' '}]`)
  page.value.edit(ls.join('\n'))
}
const tools = [
  ['heading', '标题（循环 H1–H3）', heading],
  ['bold', '粗体 Ctrl+B', () => wrap('**')],
  ['italic', '斜体 Ctrl+I', () => wrap('*')],
  ['strikethrough', '删除线', () => wrap('~~')],
  ['quote', '引用', () => prefix(/^\s*>/, () => '> ')],
  ['list', '无序列表', () => prefix(/^\s*[-*+]\s+(?!\[[ xX]\])/, () => '- ')],
  ['list-ordered', '有序列表', () => prefix(/^\s*\d+[.)]\s+/, (i) => `${i + 1}. `)],
  ['list-todo', '任务列表', () => prefix(/^\s*[-*+]\s+\[[ xX]\]/, () => '- [ ] ')],
  ['code', '代码', code],
  ['link', '链接 Ctrl+K', link],
  ['table', '表格', () => block('| 列 1 | 列 2 |\n| --- | --- |\n|  |  |\n', [2, 5])],
  ['minus', '分隔线', () => block('---\n')],
] as const

// ---- layout ----
const narrow = ref(window.innerWidth < 640)
const maxWidth = ref(window.innerWidth)
const onResize = () => {
  narrow.value = window.innerWidth < 640
  maxWidth.value = window.innerWidth
}
const width = computed(() => Math.min(prefs.width, Math.max(260, maxWidth.value - 120)))
watch(
  () => (prefs.open && !narrow.value ? width.value + 8 : 0),
  (px) => emit('offset', px),
  { immediate: true },
)
const panelStyle = computed(() => {
  const hex = prefs.bg.slice(1)
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16))
  return {
    width: narrow.value ? undefined : width.value + 'px',
    background: `rgba(${r}, ${g}, ${b}, ${prefs.opacity})`,
    color: prefs.color,
    '--nb-size': prefs.size + 'px',
  }
})
function resize(e: PointerEvent) {
  const handle = e.currentTarget as HTMLElement
  handle.setPointerCapture(e.pointerId)
  const move = (ev: PointerEvent) => {
    prefs.width = Math.round(Math.min(900, Math.max(260, window.innerWidth - ev.clientX - 14)))
  }
  const up = () => {
    handle.removeEventListener('pointermove', move)
    handle.removeEventListener('pointerup', up)
    handle.removeEventListener('pointercancel', up)
  }
  handle.addEventListener('pointermove', move)
  handle.addEventListener('pointerup', up)
  handle.addEventListener('pointercancel', up)
}
function toggle() {
  prefs.open = !prefs.open
  settings.value = false
  if (prefs.open) page.value.refresh()
}
function select(id: NoteDoc) {
  if (tab.value === id) return
  void page.value.sync()
  tab.value = id
  pageFor(id).refresh()
}
function resetLook() {
  const { open, width } = prefs
  Object.assign(prefs, defaults(), { open, width })
}

// ---- status line ----
const now = ref(Date.now())
const names = computed(() => new Map(api.members.value.map((m: any) => [m.userId, m.displayName])))
const status = computed(() => {
  const d = doc.value
  if (!d.loaded) return d.offline ? '离线' : '载入中…'
  if (d.full) return '已满，请精简后继续同步'
  if (d.offline) return d.dirty ? '离线，恢复后自动同步' : '离线'
  return d.dirty ? '同步中…' : '已同步'
})
const edited = computed(() => {
  const d = doc.value
  if (!d.at || tab.value === 'me') return ''
  const who = d.user === props.uid ? '我' : names.value.get(d.user) || '成员'
  const sec = Math.max(0, (now.value - d.at) / 1000)
  const when = sec < 60 ? '刚刚' : sec < 3600 ? `${Math.floor(sec / 60)} 分钟前`
    : new Date(d.at).toLocaleString(undefined, { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
  return `${who} · ${when}`
})
const usage = computed(() => Math.min(100, Math.round((noteBytes(doc.value.text) / NOTE_LIMIT) * 100)))

let stopSignals: (() => void) | undefined,
  ticker = 0
watch(
  () => api.connected.value,
  (on) => on && prefs.open && page.value.refresh(),
)
onMounted(async () => {
  window.addEventListener('resize', onResize)
  stopSignals = api.onNotes(({ doc: id, rev }) => {
    if (id !== 'pl' && id !== 'gm' && id !== 'me') return
    heard[id] = Math.max(heard[id], rev)
    pages[id]?.signal(rev, prefs.open && tab.value === id)
  })
  ticker = window.setInterval(() => {
    now.value = Date.now()
    // Events can be missed across reconnects; a slow poll keeps the open page honest.
    if (prefs.open) page.value.refresh()
  }, 30000)
  try {
    const res = await api.notes({ op: 'prefs' })
    Object.assign(prefs, res.prefs)
  } catch (e) {
    api.tell(e)
  }
  prefsReady = true
  if (prefs.open) page.value.refresh()
})
onBeforeUnmount(() => {
  window.removeEventListener('resize', onResize)
  stopSignals?.()
  clearInterval(ticker)
  clearTimeout(prefsTimer)
  for (const p of Object.values(pages)) p?.close()
  emit('offset', 0)
})
</script>
<template>
  <button v-if="!prefs.open" class="float notebook-tab" title="共享笔记" aria-label="打开共享笔记" @click="toggle">
    <Icon name="notebook-pen" /><span>笔记</span><i v-if="anyUnread" class="dot" />
  </button>
  <aside v-else class="notebook" :class="{ narrow }" :style="panelStyle" aria-label="共享笔记" @keydown.stop @contextmenu.stop>
    <div v-if="!narrow" class="nb-resize" title="拖动调整宽度" @pointerdown.prevent="resize" />
    <header class="nb-head">
      <div class="nb-tabs" role="tablist">
        <button v-for="t in tabs" :key="t.id" role="tab" :aria-selected="tab === t.id" :title="t.tip"
          :class="{ active: tab === t.id }" @click="select(t.id)">
          <Icon :name="t.icon" :size="15" />{{ t.label }}<i v-if="unread(t.id)" class="dot" />
        </button>
      </div>
      <button title="外观设置" aria-label="外观设置" :class="{ active: settings }" @click="settings = !settings">
        <Icon name="palette" :size="17" />
      </button>
      <button title="收起笔记" aria-label="收起笔记" @click="toggle"><Icon name="panel-right-close" :size="17" /></button>
    </header>
    <div v-if="settings" class="nb-settings">
      <label>背景颜色<input type="color" v-model="prefs.bg" aria-label="背景颜色" /></label>
      <label>字体颜色<input type="color" v-model="prefs.color" aria-label="字体颜色" /></label>
      <label>不透明度 {{ Math.round(prefs.opacity * 100) }}%
        <input type="range" min="20" max="100" :value="Math.round(prefs.opacity * 100)" aria-label="不透明度"
          @input="prefs.opacity = Number(($event.target as HTMLInputElement).value) / 100" /></label>
      <label>字号 {{ prefs.size }}px
        <input type="range" min="11" max="22" v-model.number="prefs.size" aria-label="字号" /></label>
      <div class="row"><small>外观只对自己生效</small><button @click="resetLook">恢复默认</button></div>
    </div>
    <div class="nb-bar">
      <template v-if="view !== 'preview'">
        <button v-for="[icon, label, run] in tools" :key="icon" :title="label" :aria-label="label" @click="run()">
          <Icon :name="icon" :size="16" />
        </button>
        <span class="nb-ink" title="字体颜色：点击应用，右侧选色">
          <button aria-label="字体颜色" @click="paint('color')"><Icon name="baseline" :size="16" />
            <i :style="{ background: ink.color }" /></button>
          <input type="color" :value="ink.color" aria-label="选择字体颜色" @change="pick('color', $event)" />
        </span>
        <span class="nb-ink" title="背景颜色：点击应用，右侧选色">
          <button aria-label="背景颜色" @click="paint('bg')"><Icon name="highlighter" :size="16" />
            <i :style="{ background: ink.bg }" /></button>
          <input type="color" :value="ink.bg" aria-label="选择背景颜色" @change="pick('bg', $event)" />
        </span>
      </template>
      <span class="grow" />
      <div v-if="writable" class="nb-modes" role="group" aria-label="显示方式">
        <button title="编辑" aria-label="编辑" :class="{ active: mode === 'edit' }" @click="mode = 'edit'"><Icon name="pencil-line" :size="15" /></button>
        <button title="上下分屏" aria-label="上下分屏" :class="{ active: mode === 'split' }" @click="mode = 'split'"><Icon name="rows-2" :size="15" /></button>
        <button title="预览" aria-label="预览" :class="{ active: mode === 'preview' }" @click="mode = 'preview'"><Icon name="eye" :size="15" /></button>
      </div>
      <small v-else-if="doc.loaded" class="nb-readonly"><Icon name="lock" :size="13" />只读</small>
    </div>
    <div class="nb-body" :class="view">
      <textarea v-if="view !== 'preview'" ref="area" :value="doc.text" :readonly="!writable" spellcheck="false"
        :placeholder="tab === 'me' ? '只有你能看到这里……' : tab === 'gm' ? 'GM 之间共享的笔记……' : '频道成员共享的日记，支持 Markdown……'"
        aria-label="笔记内容" @input="onInput" @compositionstart="composing = true" @compositionend="compositionEnd"
        @keydown="keys" @blur="page.sync()" />
      <article v-if="view !== 'edit'" class="nb-preview" @click="toggleTask">
        <div v-if="doc.text.trim()" v-html="html" />
        <p v-else class="muted">{{ doc.loaded ? '还没有内容' : '载入中…' }}</p>
      </article>
    </div>
    <footer class="nb-foot">
      <span :class="{ danger: doc.full, gold: doc.offline }">{{ status }}</span>
      <span v-if="edited" class="grow">{{ edited }}</span><span v-else class="grow" />
      <span :title="`容量 ${usage}%`">{{ usage }}%</span>
    </footer>
  </aside>
</template>
