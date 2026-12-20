<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { clamp, effects, ringStyles, type Bar, type Effect, type Grid, type Piece, type RingStyle } from './model'
import { pieceLayout, type Camera, type Overlay } from './render'
import type { Pose } from './projection'
import type { QuickMenu } from './interaction'
import type { connection } from './connection'
import Icon from './Icon.vue'

// FVTT-style token HUD: controls ring the token and every value is edited in place.
// One HUD also serves a multi-selection: values apply to every token, and `+n`/`-n` adjust each from its own value.
const props = defineProps<{
  menu: QuickMenu
  gm: boolean
  api: ReturnType<typeof connection>
  cam: Camera
  over: Overlay
  grid: Grid
  displayed: Pose[]
}>()
const emit = defineEmits<{ close: []; inspect: []; form: []; batch: [action: string] }>()
const ids = props.menu.tokens.map(t => t.id)
// Read the live scene on every use: edits made here or by others must not be based on the opening snapshot.
function live() {
  const pieces = props.api.state.value?.scene.pieces || []
  return ids.map(id => pieces.find(t => t.id === id)).filter((t): t is Piece => !!t)
}
const tokens = computed(live)
const first = computed(() => tokens.value[0])
const multi = ids.length > 1
const editable = computed(() => props.gm || tokens.value.every(t => !t.locked))
const root = ref<HTMLElement>()
const keys = Object.keys(effects) as Effect[]
const palette = ref<'effects' | 'rings' | ''>('')
const palettes = ['#ff8676', '#83c8ff', '#67e3bb', '#f8c763', '#b79aff', '#ffffff']
const ringColors = { 珊瑚红: '#ff7167', 金黄: '#ffcc55', 薄荷绿: '#66e2c1', 天蓝: '#63bcff', 紫罗兰: '#be92ff', 玫红: '#ff85bf' }
const rings = (Object.keys(ringStyles) as RingStyle[]).filter(k => k !== 'none')
const ringButton = ref<HTMLButtonElement>()
const currentRing = computed(() => shared(t => t.ring && t.ring !== 'none' ? `${t.ring}:${t.color}` : 'none'))
function closeRings() {
  palette.value = ''
  ringButton.value?.focus()
}
function applyRing(ring: RingStyle, color?: string) {
  commit(t => (t.ring ?? 'none') === ring && (!color || t.color === color) ? undefined : color ? { ring, color } : { ring })
  closeRings()
}

const frame = computed(() => {
  const { cam, displayed, grid } = props
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity
  const targets = displayed.filter(p => ids.includes(p.t.id))
  if (!targets.length) return { display: 'none' }
  for (const pose of targets) {
    const { corner } = pieceLayout(pose.t, grid, cam.z, false, pose)
    const { x, y } = pose.center
    left = Math.min(left, x - corner)
    top = Math.min(top, y - corner)
    right = Math.max(right, x + corner)
    bottom = Math.max(bottom, y + corner)
  }
  // Keep both button columns apart when the token is tiny on screen.
  const grow = (a: number, b: number) => Math.max(0, 64 - (b - a)) / 2
  const gx = grow(left, right), gy = grow(top, bottom)
  const raised = cam.pitch < 90
  const width = Math.min(right - left + 2 * gx, raised ? Math.max(64, innerWidth - 120) : Infinity)
  const height = Math.min(bottom - top + 2 * gy, raised ? Math.max(64, innerHeight - 220) : Infinity)
  // Keep the resource panel clear of the side columns on small tokens.
  const column = Math.max(4, props.gm ? 5 : 2)
  const reach = Math.max(height / 2 + 12, (column * 38 + (column - 1) * 7) / 2 + 8)
  const barPanel = Math.min(320, Math.max(236, width), innerWidth - 16)
  let x = (left + right) / 2, y = (top + bottom) / 2
  if (raised) {
    // Keep both columns and the first resource accessible even at high altitude or near a corner.
    const margin = Math.max(barPanel / 2 + 8, width / 2 + 60)
    x = clamp(x, margin, innerWidth - margin)
    const min = Math.max(reach, height / 2 + 82)
    const available = innerHeight - (innerHeight >= 400 ? 112 : 0)
    const below = Math.min(36 + rows.value.length * 35, Math.max(40, available - min - reach))
    y = clamp(y, min, Math.max(min, available - reach - below))
  }
  const panelWidth = 234, panelHeight = 188
  const after = x + width / 2 + 62, before = x - width / 2 - 62 - panelWidth
  const fitsRight = after + panelWidth + 8 <= window.innerWidth
  const stacked = !fitsRight && before < 8
  const ringX = stacked ? x - panelWidth / 2 : fitsRight ? after : before
  const below = y + reach
  const ringY = stacked
    ? below + panelHeight + 8 <= window.innerHeight ? below : y - reach - panelHeight
    : y - panelHeight / 2
  return {
    left: `${x - width / 2}px`, top: `${y - height / 2}px`, width: `${width}px`, height: `${height}px`,
    '--panel': `${barPanel}px`, '--reach': `${reach}px`,
    '--bar-limit': raised ? `${Math.max(36, innerHeight - below - (innerHeight >= 400 ? 112 : 6))}px` : 'none',
    '--ring-x': `${ringX}px`, '--ring-y': `${ringY}px`,
  }
})

// Undefined means the selected tokens disagree.
function shared<T>(read: (t: Piece) => T) {
  const list = tokens.value
  if (!list.length) return undefined
  const v = read(list[0])
  return list.every(t => read(t) === v) ? v : undefined
}
const all = (k: 'hidden' | 'locked' | 'lit') => tokens.value.every(t => t[k])
const some = (k: 'hidden' | 'locked' | 'lit') => tokens.value.some(t => t[k])
const hasEffect = (k: Effect) => tokens.value.every(t => t.effects?.includes(k))
const partEffect = (k: Effect) => !hasEffect(k) && tokens.value.some(t => t.effects?.includes(k))
const fighting = computed(() => {
  const battle = props.api.state.value?.scene.battle.ids || []
  return ids.every(id => battle.includes(id))
})

type Row = {
  key: string; name: string; color: string; value?: number; max?: number; ratio: number; private?: boolean
  // Tokens that carry this resource; the rest can be filled in from the HUD.
  holders: number
}
function row(key: string, bars: Bar[]): Row {
  const bar = bars[0]
  const same = (k: 'value' | 'max') => bars.every(b => b[k] === bar[k]) ? bar[k] : undefined
  const ratio = bars.reduce((n, b) => n + clamp(b.value / b.max, 0, 1), 0) / bars.length
  return { key, name: bar.name, color: bar.color, value: same('value'), max: same('max'), ratio,
    private: bar.private, holders: bars.length }
}
// A bar with the same index may be a different resource on another token, so batches match by name.
// A batch lists every name any token has once; edits reach only the tokens that carry it.
const rows = computed<Row[]>(() => {
  const list = tokens.value, head = list[0]
  if (!head) return []
  if (!multi) return head.bars.map((bar, i) => row(String(i), [bar]))
  const names = [...new Set(list.flatMap(t => t.bars.map(b => b.name)))]
  return names.flatMap(name => {
    if (list.some(t => t.bars.filter(b => b.name === name).length > 1)) return []
    return [row(name, list.flatMap(t => t.bars.filter(b => b.name === name)))]
  })
})
const missing = (r: Row) => tokens.value.length - r.holders
const barIndex = (t: Piece, key: string) => multi ? t.bars.findIndex(b => b.name === key) : Number(key)

// Serialize writes: each one is built from the scene the previous write produced.
let queue: Promise<unknown> = Promise.resolve()
function commit(build: (t: Piece) => Partial<Piece> | undefined) {
  queue = queue.then(async () => {
    const items = live().flatMap(t => {
      const patch = build(t)
      return patch ? [{ id: t.id, version: t.version, patch }] : []
    })
    if (items.length) await props.api.update({ op: 'batch', items })
  })
}
const round = (n: number) => Math.round(n * 100) / 100
function changeBar(key: string, field: 'value' | 'max', next: (current: number, bar: Bar) => number) {
  commit(t => {
    const i = barIndex(t, key)
    if (i < 0 || i >= t.bars.length) return
    const bars: Bar[] = t.bars.map(b => ({ ...b }))
    const v = round(next(bars[i][field], bars[i]))
    bars[i][field] = field === 'max' ? clamp(v, 1, 999999) : clamp(v, -999999, 999999)
    if (bars[i][field] === t.bars[i][field]) return
    return { bars }
  })
}

// `12` sets, `+3`/`-5` adjust each token from its own value, `=-2` sets a negative value,
// `满` or `max` fills each resource to its own maximum.
function amount(input: string, current: number, max?: number) {
  const text = input.replace(/\s/g, '').replace(/[＋]/g, '+').replace(/[－—]/g, '-')
  if (/^(满|max)$/i.test(text)) return max
  const m = /^(=)?([+-])?(\d+(?:\.\d*)?|\.\d+)$/.exec(text)
  if (!m) return
  const n = Number(m[3])
  if (m[1]) return m[2] === '-' ? -n : n
  return m[2] === '+' ? current + n : m[2] === '-' ? current - n : n
}

const editing = ref('')
const draft = ref('')
let initial = ''
function begin(key: string, value: unknown) {
  if (!editable.value) return
  palette.value = ''
  editing.value = key
  draft.value = initial = value === undefined ? '' : String(value)
  void nextTick(() => root.value?.querySelector<HTMLInputElement>('input.editing')?.select())
}
function save() {
  const key = editing.value, value = draft.value.trim()
  editing.value = ''
  if (!key || value === initial.trim()) return
  if (key === 'name' || key === 'label' || key === 'mark') {
    const text = value.slice(0, key === 'mark' ? 16 : 64)
    commit(t => t[key] === text ? undefined : { [key]: text })
    return
  }
  const [kind, bar = ''] = key.split(':')
  if (kind === 'n') {
    const name = value.slice(0, 16)
    if (!name) return
    // Never merge two resources: a token that already has the new name keeps both unchanged.
    if (live().some(t => barIndex(t, bar) >= 0 && t.bars.some(b => b.name === name)))
      props.api.tell(`部分棋子已有「${name}」，这些棋子未改名`)
    commit(t => {
      const i = barIndex(t, bar)
      if (i < 0 || i >= t.bars.length || t.bars.some(b => b.name === name)) return
      return { bars: t.bars.map((b, j) => j === i ? { ...b, name } : b) }
    })
    return
  }
  if (!value) return
  if (amount(value, 0, kind === 'v' ? 0 : undefined) === undefined) {
    props.api.tell(kind === 'v' ? '请输入数字，例如 12、-5、+3、=-2 或 满' : '请输入数字，例如 12、-5、+3')
    return
  }
  if (kind === 'size')
    commit(t => {
      const size = clamp(round(amount(value, t.size)!), 0.25, 20)
      return size === t.size ? undefined : { size }
    })
  else if (kind === 'm') changeBar(bar, 'max', v => amount(value, v)!)
  else changeBar(bar, 'value', (v, b) => amount(value, v, b.max)!)
}
function cancel() {
  editing.value = ''
}

// Step buttons gather quick clicks into one write.
const nudges = reactive<Record<string, number>>({})
let timer = 0
function nudge(key: string, e: MouseEvent, sign: number) {
  nudges[key] = round((nudges[key] || 0) + sign * (e.shiftKey ? 5 : 1))
  clearTimeout(timer)
  timer = window.setTimeout(flush, 450)
}
function flush() {
  clearTimeout(timer)
  for (const [key, delta] of Object.entries(nudges)) {
    delete nudges[key]
    if (delta) changeBar(key, 'value', v => v + delta)
  }
}
function shown(row: Row) {
  if (row.value === undefined) return nudges[row.key] ? `${nudges[row.key] > 0 ? '+' : ''}${nudges[row.key]}` : '不同'
  return String(round(row.value + (nudges[row.key] || 0)))
}

function flip(k: 'hidden' | 'locked' | 'lit') {
  const v = !all(k)
  commit(t => t[k] === v ? undefined : { [k]: v })
}
function toggleEffect(k: Effect) {
  const on = !hasEffect(k)
  commit(t => {
    const set = new Set(t.effects || [])
    if (set.has(k) === on) return
    if (on) set.add(k)
    else set.delete(k)
    return { effects: keys.filter(e => set.has(e)) }
  })
}
// Add one resource to every selected token, or give a listed resource to the tokens that lack it.
function grant(bar: Bar) {
  const full = live().filter(t => !t.bars.some(b => b.name === bar.name) && t.bars.length >= 6).length
  if (full) props.api.tell(`${full} 枚棋子已有 6 条资源，未添加「${bar.name}」`)
  commit(t => t.bars.length >= 6 || t.bars.some(b => b.name === bar.name) ? undefined : {
    bars: [...t.bars, { ...bar, private: false }],
  })
}
function addBar() {
  const used = new Set(tokens.value.flatMap(t => t.bars.map(b => b.name)))
  const name = ['HP', 'MP', '护盾', '体力'].find(n => !used.has(n)) ||
    Array.from({ length: 99 }, (_, i) => `资源${i + 1}`).find(n => !used.has(n))!
  grant({ name, value: 10, max: 10, color: palettes[(first.value?.bars.length || 0) % palettes.length] })
}
function fill(r: Row) {
  const source = tokens.value.flatMap(t => t.bars).find(b => b.name === r.name)
  if (source) grant({ name: r.name, value: source.max, max: source.max, color: source.color })
}
function initiative() {
  const join = !fighting.value
  queue = queue.then(async () => {
    const battle = props.api.state.value?.scene.battle.ids || []
    if (join) await props.api.update({ op: 'battle', action: 'join', ids })
    else for (const id of ids) if (battle.includes(id)) await props.api.update({ op: 'battle', action: 'remove', id })
  })
}
const size = computed(() => {
  const t = first.value
  if (!t) return undefined
  const resizing = props.over.drag[t.id]?.size
  return resizing !== undefined && !multi ? resizing : shared(t => t.size)
})
const name = computed(() => multi ? `已选 ${ids.length} 枚` : first.value?.name)
const label = computed(() => shared(t => t.label))
const mark = computed(() => shared(t => t.mark))

onMounted(() => {
  const { bar, field } = props.menu
  if (bar !== undefined && !multi && first.value?.bars[bar]) begin(`v:${bar}`, first.value.bars[bar].value)
  else if (field) begin(field, shared(t => t[field]))
})
onBeforeUnmount(() => {
  // Closing the HUD by clicking the map keeps what was typed, as a blur would.
  save()
  flush()
})
</script>

<template>
  <div v-if="first" ref="root" class="hud" :style="frame"
    @keydown.esc.stop="editing ? cancel() : palette === 'rings' ? closeRings() : emit('close')">
    <div class="hud-top">
      <span v-if="editing === 'name'" class="pill title"><input class="editing" v-model="draft" maxlength="64"
        aria-label="名称" @keydown.enter.prevent="save" @blur="save" /></span>
      <button v-else-if="name" class="pill title" :disabled="multi || !editable" title="点击修改名称"
        @click="begin('name', first.name)">{{ name }}<Icon v-if="!editable" name="lock" :size="12" /></button>
      <button v-else-if="editable" class="pill empty" title="添加名称" aria-label="添加名称"
        @click="begin('name', '')"><Icon name="pencil" :size="14" /></button>
      <span v-if="editing === 'mark'" class="pill"><Icon name="flag" :size="13" /><input class="editing" v-model="draft"
        maxlength="16" placeholder="文字标记" aria-label="文字标记" @keydown.enter.prevent="save" @blur="save" /></span>
      <button v-else-if="editable || mark" class="pill" :class="{ empty: !mark }" title="文字标记（头顶短标签）"
        :disabled="!editable" @click="begin('mark', mark)">
        <Icon name="flag" :size="13" />{{ mark === undefined ? '不同' : mark || '文字标记' }}
      </button>
    </div>

    <div class="hud-col left">
      <div class="hud-btn size" title="尺寸（格），可输入 +0.5 或 -1；拖动四角缩放，按住 Shift 以半格为步长">
        <input v-if="editing === 'size'" class="editing" v-model="draft" aria-label="尺寸"
          @keydown.enter.prevent="save" @blur="save" />
        <button v-else :disabled="!editable" @click="begin('size', size)">{{ size ?? '—' }}</button>
        <small>格</small>
      </div>
      <button class="hud-btn" :title="multi ? '批量表单（更多字段）' : '完整属性'" :disabled="!editable"
        @click="multi ? emit('form') : emit('inspect')"><Icon name="settings" :size="19" /></button>
      <button class="hud-btn" title="复制" :disabled="!editable" @click="emit('batch', 'copy')"><Icon name="copy" :size="18" /></button>
      <button v-if="gm" class="hud-btn" :class="{ on: all('locked'), part: !all('locked') && some('locked') }"
        :aria-pressed="all('locked')" title="锁定" @click="flip('locked')">
        <Icon :name="all('locked') ? 'lock' : 'lock-open'" :size="18" /></button>
      <button class="hud-btn danger" title="删除" :disabled="!editable" @click="emit('batch', 'remove')"><Icon name="trash-2" :size="18" /></button>
    </div>

    <div class="hud-col right">
      <button v-if="gm" class="hud-btn" :class="{ on: all('hidden'), part: !all('hidden') && some('hidden') }"
        :aria-pressed="all('hidden')" title="对玩家隐藏" @click="flip('hidden')">
        <Icon :name="all('hidden') ? 'eye-off' : 'eye'" :size="19" /></button>
      <button class="hud-btn" :class="{ on: palette === 'effects' }" :aria-expanded="palette === 'effects'" title="状态效果" :disabled="!editable"
        @click="palette = palette === 'effects' ? '' : 'effects'"><Icon name="sparkles" :size="19" /></button>
      <button v-if="gm" class="hud-btn" :class="{ on: fighting }" :aria-pressed="fighting"
        :title="fighting ? '移出先攻' : '加入先攻'" @click="initiative"><Icon name="swords" :size="19" /></button>
      <button ref="ringButton" class="hud-btn" :class="{ on: palette === 'rings', part: currentRing === undefined }"
        :aria-expanded="palette === 'rings'" title="状态环" :disabled="!editable"
        @click="palette = palette === 'rings' ? '' : 'rings'">
        <span v-if="currentRing && currentRing !== 'none'" class="ring" :class="first.ring" :style="{ color: first.color }" />
        <Icon v-else name="circle" :size="21" />
      </button>
      <button class="hud-btn" :class="{ on: all('lit'), part: !all('lit') && some('lit') }" :aria-pressed="all('lit')"
        title="携带光源" :disabled="!editable" @click="flip('lit')"><Icon name="sun" :size="19" /></button>
    </div>

    <div v-if="palette === 'rings' && editable" class="hud-rings" role="group" aria-label="状态环">
      <div class="ring-head">
        <strong>状态环</strong>
        <button title="移除状态环" :disabled="currentRing === 'none'" @click="applyRing('none')"><Icon name="ban" :size="14" />无环</button>
        <button title="关闭状态环面板" @click="closeRings"><Icon name="x" :size="16" /></button>
      </div>
      <template v-for="ring in rings" :key="ring">
        <button v-for="(color, label) in ringColors" :key="color" :title="`${label} · ${ringStyles[ring]}`"
          :aria-label="`${label} · ${ringStyles[ring]}`" :aria-pressed="currentRing === `${ring}:${color}`"
          @click="applyRing(ring, color)">
          <span class="ring" :class="ring" :style="{ color }" />
        </button>
      </template>
    </div>
    <div v-if="palette === 'effects'" class="hud-effects" role="group" aria-label="状态效果">
      <button v-for="key in keys" :key="key" :title="effects[key][0]" :aria-label="effects[key][0]"
        :aria-pressed="hasEffect(key)" :class="{ on: hasEffect(key), part: partEffect(key) }"
        :style="{ '--effect': effects[key][1] }" @click="toggleEffect(key)"><Icon :name="key" :size="20" /></button>
    </div>

    <div class="hud-bottom">
      <div v-for="row in rows" :key="row.key" class="hud-bar" :style="{ '--bar': row.color }">
        <span class="fill" :style="{ width: `calc((100% - 4px) * ${row.ratio})` }" />
        <span class="label">
          <input v-if="editing === `n:${row.key}`" class="editing name" v-model="draft" maxlength="16" aria-label="资源名"
            @keydown.enter.prevent="save" @blur="save" />
          <button v-else class="name" :disabled="!editable" :title="multi ? '点击为所有持有者改名' : '点击改名'"
            @click="begin(`n:${row.key}`, row.name)">{{ row.name }}<Icon v-if="row.private" name="eye-off" :size="11" /></button>
          <button v-if="multi && missing(row)" class="holders" :disabled="!editable"
            :title="`${row.holders}/${tokens.length} 枚拥有；点击为其余 ${missing(row)} 枚添加（当前值取最大值）`"
            @click="fill(row)">{{ row.holders }}/{{ tokens.length }}<Icon name="plus" :size="10" /></button>
        </span>
        <button class="step" :disabled="!editable" title="减 1（Shift 减 5）" aria-label="减少"
          @click="nudge(row.key, $event, -1)"><Icon name="minus" :size="13" /></button>
        <input v-if="editing === `v:${row.key}`" class="editing num" v-model="draft" :aria-label="`${row.name} 当前值`"
          placeholder="12 / -5 / +3 / 满" @keydown.enter.prevent="save" @blur="save" />
        <button v-else class="num" :disabled="!editable"
          :title="multi ? '输入数值统一设置，+n/-n 各自增减，「满」各自回满' : '点击编辑，可输入 -5、+3 或 满'"
          @click="begin(`v:${row.key}`, row.value)">{{ shown(row) }}</button>
        <span class="slash">/</span>
        <input v-if="editing === `m:${row.key}`" class="editing num" v-model="draft" :aria-label="`${row.name} 最大值`"
          @keydown.enter.prevent="save" @blur="save" />
        <button v-else class="num max" :disabled="!editable" title="最大值" @click="begin(`m:${row.key}`, row.max)">
          {{ row.max ?? '不同' }}</button>
        <button class="step" :disabled="!editable" title="加 1（Shift 加 5）" aria-label="增加"
          @click="nudge(row.key, $event, 1)"><Icon name="plus" :size="13" /></button>
      </div>
      <div class="hud-foot">
        <span v-if="editing === 'label'" class="pill grow"><Icon name="type" :size="13" /><input class="editing"
          v-model="draft" maxlength="64" placeholder="文字标签" aria-label="文字标签"
          @keydown.enter.prevent="save" @blur="save" /></span>
        <button v-else class="pill grow" :class="{ empty: !label }" :disabled="!editable" title="文字标签（脚下说明）"
          @click="begin('label', label)"><Icon name="type" :size="13" />{{ label === undefined ? '不同' : label || '文字标签' }}</button>
        <button v-if="editable && tokens.some((t) => t.bars.length < 6)" class="pill"
          :title="multi ? `为所选 ${tokens.length} 枚棋子各添加同一条资源` : '添加资源条'" @click="addBar">
          <Icon name="plus" :size="13" />资源</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.hud {
  position: fixed;
  z-index: 4;
  pointer-events: none;
  --hud-bg: #121817ee;
  --hud-edge: #ffffff30;
  --hud-on: #ffb35c;
}
.hud > * { pointer-events: auto; }
.hud button, .hud input { min-height: 0; }
.hud-col {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  display: flex;
  flex-direction: column;
  gap: 7px;
}
.left { right: calc(100% + 14px); }
.right { left: calc(100% + 14px); }
.hud-btn {
  width: 38px;
  height: 38px;
  padding: 0;
  border-radius: 9px;
  background: var(--hud-bg);
  border: 1.5px solid var(--hud-edge);
  color: #e8efed;
  box-shadow: 0 3px 10px #0009;
}
.hud-btn:hover:not(:disabled) { background: #26302e; border-color: #ffffff70; }
.hud-btn.on { border-color: var(--hud-on); color: var(--hud-on); }
.hud-btn.part { border-style: dashed; border-color: #ffb35c99; }
.hud-btn.danger { color: #ffa49c; }
.size {
  position: relative;
  display: grid;
  place-items: center;
  font-variant-numeric: tabular-nums;
}
.size button, .size input {
  width: 100%;
  height: 100%;
  padding: 0 0 7px;
  font-weight: 700;
  font-size: 14px;
  text-align: center;
  background: transparent;
  border: 0;
}
.size small { position: absolute; bottom: 2px; font-size: 9px; color: #9fb0ac; pointer-events: none; }
.hud-top, .hud-bottom {
  position: absolute;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 5px;
}
.hud-top { bottom: calc(100% + 12px); max-width: min(320px, 100% + 16px); }
.hud-bottom { top: calc(50% + var(--reach)); width: var(--panel); max-height: var(--bar-limit); overflow: auto; }
.hud-bottom > * { flex-shrink: 0; }
.pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 100%;
  min-height: 26px;
  padding: 3px 10px;
  border-radius: 13px;
  background: var(--hud-bg);
  border: 1px solid var(--hud-edge);
  box-shadow: 0 2px 8px #0008;
  overflow: hidden;
  text-overflow: ellipsis;
}
.pill.title { font-weight: 700; font-size: 14px; }
.pill.empty { color: #93a29f; border-style: dashed; }
.pill input { width: 150px; min-width: 0; padding: 0 2px; background: transparent; border: 0; outline: none; }
.pill.title input { font-weight: 700; }
.pill:disabled { opacity: 1; }
.hud-bar {
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1fr) 24px minmax(44px, auto) auto minmax(38px, auto) 24px;
  align-items: center;
  width: 100%;
  height: 30px;
  padding: 0 3px 0 0;
  border-radius: 7px;
  background: #0b100fee;
  border: 1px solid var(--hud-edge);
  box-shadow: 0 2px 8px #0008;
  overflow: hidden;
  font-variant-numeric: tabular-nums;
}
.fill {
  position: absolute;
  inset: 2px auto 2px 2px;
  border-radius: 5px;
  background: linear-gradient(90deg, color-mix(in srgb, var(--bar) 70%, #000), var(--bar));
  opacity: 0.85;
  pointer-events: none;
  transition: width 0.2s;
}
.hud-bar > :not(.fill) { position: relative; text-shadow: 0 1px 2px #000c, 0 0 3px #000a; }
.hud-bar button { height: 26px; padding: 0 4px; border-radius: 5px; }
.hud-bar button:hover:not(:disabled) { background: #00000055; }
.hud-bar button:disabled { opacity: 1; cursor: default; }
.hud-bar .label { display: flex; align-items: center; min-width: 0; gap: 2px; }
.hud-bar .name { justify-content: flex-start; gap: 3px; padding-left: 8px; font-size: 12px; font-weight: 600; overflow: hidden; min-width: 0; }
.hud-bar .holders {
  gap: 1px;
  height: 18px;
  padding: 0 4px;
  font-size: 10px;
  font-weight: 700;
  color: #ffe3a3;
  border: 1px dashed #ffe3a399;
  border-radius: 9px;
  text-shadow: none;
}
.hud-bar .num { font-size: 15px; font-weight: 800; justify-content: center; }
.hud-bar .max { font-size: 13px; font-weight: 600; color: #e3ebe9; }
.hud-bar .slash { color: #d2dbd9; }
.hud-bar .step { width: 24px; padding: 0; color: #e8efed; opacity: 0.75; }
.hud-bar .step:hover { opacity: 1; }
.hud-bar input {
  height: 24px;
  padding: 0 4px;
  text-align: center;
  font-weight: 700;
  background: #0b100f;
  border: 1px solid var(--mint);
  text-shadow: none;
}
.hud-bar input.name { text-align: left; margin-left: 4px; }
.hud-bar input.num { width: 74px; }
.hud-foot { display: flex; gap: 5px; width: 100%; justify-content: center; }
.hud-foot .grow { flex: 1; justify-content: center; }
.hud-rings {
  position: fixed;
  z-index: 1;
  --width: min(234px, 100vw - 16px);
  width: var(--width);
  left: clamp(8px, var(--ring-x), 100vw - var(--width) - 8px);
  top: clamp(8px, var(--ring-y), 100dvh - 196px);
  max-height: calc(100dvh - 16px);
  overflow: auto;
  display: grid;
  grid-template-columns: repeat(6, 1fr);
  gap: 2px;
  padding: 6px;
  border: 1px solid var(--hud-edge);
  border-radius: 8px;
  background: #121817fa;
  box-shadow: 0 4px 16px #0009;
}
.ring-head { grid-column: 1 / -1; display: flex; align-items: center; padding-left: 6px; }
.ring-head strong { margin-right: auto; font-size: 13px; }
.hud-rings button { height: 34px; padding: 0; border: 1px solid transparent; background: transparent; }
.ring-head button { height: 30px; padding: 0 6px; font-size: 12px; gap: 4px; }
.hud-rings button:hover:not(:disabled), .hud-rings button:focus-visible { background: #ffffff18; }
.hud-rings button[aria-pressed=true] { border-color: var(--mint); background: #66e2c11c; }
.ring { display: block; width: 20px; height: 20px; border: 2px solid; border-radius: 50%; }
.ring.double { border: 4px double; width: 22px; height: 22px; }
.ring.dashed { border-style: dashed; }
.ring.dotted { border-style: dotted; }
@media (prefers-reduced-motion: no-preference) {
  .hud-rings { animation: slide-in 130ms ease-out; }
  @keyframes slide-in { from { opacity: 0; transform: translateX(-8px); } }
}
.hud-effects {
  position: fixed;
  z-index: 1;
  top: clamp(8px, var(--ring-y), 100dvh - 132px);
  left: clamp(8px, var(--ring-x), 100vw - 170px);
  display: grid;
  grid-template-columns: repeat(4, 34px);
  gap: 4px;
  padding: 6px;
  border-radius: 10px;
  background: var(--hud-bg);
  border: 1px solid var(--hud-edge);
  box-shadow: 0 4px 14px #000a;
}
.hud-effects button {
  width: 34px;
  height: 34px;
  padding: 0;
  border-radius: 7px;
  color: #7f8e8b;
  border: 1px solid transparent;
}
.hud-effects button.on { color: var(--effect); border-color: var(--effect); background: #0b1110; }
.hud-effects button.part { color: var(--effect); border: 1px dashed var(--effect); opacity: 0.8; }
</style>
