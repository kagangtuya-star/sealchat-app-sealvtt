<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { clamp, effects, type Bar, type Effect, type Piece } from './model'
import type { QuickMenu } from './interaction'
import type { connection } from './connection'
import Icon from './Icon.vue'
import CharacterField from './CharacterField.vue'

const props = defineProps<{
  menu: QuickMenu
  gm: boolean
  api: ReturnType<typeof connection>
}>()
const emit = defineEmits(['close', 'inspect', 'join', 'batch'])
// Keep the versions from when the menu opened. A remote edit must not be overwritten.
const tokens = props.menu.tokens
const first = tokens[0]
const multi = tokens.length > 1
const editable = props.gm || tokens.every(t => !t.locked)
const root = ref<HTMLFormElement>()
const style = ref({})
const saving = ref(false)
const patch = reactive<Partial<Piece>>({})
const toggles = reactive<Partial<Record<Effect, boolean>>>({})
const keys = Object.keys(effects) as Effect[]
const numeric = [
  ['size', '尺寸', 0.25, 20], ['rotation', '角度', -360, 360], ['layer', '层级', -999, 999],
  ['elevation', '高度（格）', -100, 100],
  ['light', '明亮', 0, 100], ['dim', '微光', 0, 100], ['sight', '视野', 0, 100],
  ['angle', '视角', 1, 360], ['modifier', '先攻修正', -999, 999],
] as const
const fields = [['name', '名称'], ['label', '文字标签'], ['mark', '文字标记']] as const
const flags = [['lit', '光源', 'sun'], ['hidden', '隐藏', 'eye-off'], ['locked', '锁定', 'lock']] as const
const mixed = (k: keyof Piece) => tokens.some(t => t[k] !== first[k])
const current = (k: keyof Piece) => patch[k] ?? (mixed(k) ? undefined : first[k])
const enabled = (k: Effect) => toggles[k] ?? tokens.every(t => t.effects?.includes(k))
function toggle(k: Effect) {
  if (k in toggles && (!toggles[k] || !tokens.some(t => t.effects?.includes(k)))) delete toggles[k]
  else toggles[k] = !enabled(k)
}
type Row = {
  name: string
  indexes: number[]
  value?: number
  max?: number
  delta: boolean
  added?: boolean
  original?: number
  limit?: number
}
// A bar with the same index may represent a different resource on another token.
const rows = ref<Row[]>([])
first.bars.forEach((bar, i) => {
  const indexes = tokens.map(t => multi ? t.bars.findIndex(b => b.name === bar.name) : i)
  if (multi && tokens.some(t => t.bars.filter(b => b.name === bar.name).length !== 1)) return
  const same = (k: 'value' | 'max') => tokens.every((t, j) => t.bars[indexes[j]][k] === bar[k])
  rows.value.push({ name: bar.name, indexes, delta: false,
    original: same('value') ? bar.value : undefined, limit: same('max') ? bar.max : undefined })
})
const canAdd = computed(() => tokens.every(t => t.bars.length + rows.value.filter(r => r.added).length < 6))
function add() {
  const name = ['HP', 'MP', '护盾', '体力'].find(n =>
    !tokens.some(t => t.bars.some(b => b.name === n)) && !rows.value.some(r => r.name === n))
  rows.value.push({ name: name || '资源', indexes: [], value: 10, max: 10, delta: false, added: true })
}
function setNumber(e: Event, target: object, key: string) {
  const input = e.target as HTMLInputElement
  if (input.value === '') Reflect.deleteProperty(target, key)
  else Reflect.set(target, key, input.valueAsNumber)
}
const changed = computed(() => Object.keys(patch).length || Object.keys(toggles).length ||
  rows.value.some(r => r.added || r.value !== undefined || r.max !== undefined))
async function save() {
  if (!editable || !changed.value || saving.value) return
  const items = tokens.map((t, i) => {
    const values = { ...patch }
    if (Object.keys(toggles).length) values.effects = keys.filter(k => toggles[k] ?? t.effects?.includes(k))
    if (rows.value.some(r => r.added || r.value !== undefined || r.max !== undefined)) {
      const bars: Bar[] = t.bars.map(b => ({ ...b }))
      for (const row of rows.value) {
        if (row.added) {
          bars.push({ name: row.name, value: row.value!, max: row.max!, color: ['#ff8676', '#83c8ff', '#67e3bb'][bars.length % 3] })
          continue
        }
        const b = bars[row.indexes[i]]
        if (row.value !== undefined) b.value = row.delta ? b.value + row.value : row.value
        if (row.max !== undefined) b.max = row.max
      }
      values.bars = bars
    }
    return { id: t.id, version: t.version, patch: values }
  })
  saving.value = true
  const result = await props.api.update({ op: 'batch', items })
  saving.value = false
  if (result) emit('close')
}
function place() {
  const el = root.value!
  const { x, y } = props.menu
  const gap = 48
  const left = x + el.offsetWidth + gap <= innerWidth ? x + gap : x - el.offsetWidth - gap
  style.value = {
    left: `${clamp(left, 6, innerWidth - el.offsetWidth - 6)}px`,
    top: `${clamp(y - 20, 6, innerHeight - el.offsetHeight - 6)}px`,
  }
}
const observer = new ResizeObserver(place)
onMounted(() => {
  place()
  observer.observe(root.value!)
  window.addEventListener('resize', place)
  const input = root.value!.querySelector<HTMLInputElement>(`[data-bar="${props.menu.bar}"]`) ||
    root.value!.querySelector<HTMLInputElement>(`[data-field="${props.menu.field || 'name'}"]`)
  input?.select()
})
onBeforeUnmount(() => {
  observer.disconnect()
  window.removeEventListener('resize', place)
})
</script>

<template>
  <form ref="root" class="float quick" :style="style" @submit.prevent="save" @keydown.esc.stop="$emit('close')">
    <header class="row">
      <strong class="grow">{{ multi ? `批量编辑 · ${tokens.length} 枚` : first.name }}</strong>
      <button v-if="gm" type="button" title="加入先攻" @click="$emit('join')"><Icon name="swords" /></button>
      <button v-if="editable && !multi" type="button" title="棋子属性" @click="$emit('inspect')"><Icon name="settings" /></button>
      <button type="button" title="关闭" @click="$emit('close')"><Icon name="x" /></button>
    </header>
    <template v-if="editable">
      <div class="row">
        <b>资源</b>
        <small class="grow" v-if="multi">同名资源</small>
        <button type="button" title="添加资源" :disabled="!canAdd" @click="add"><Icon name="plus" /></button>
      </div>
      <div class="resource" v-for="(r, i) in rows" :key="i">
        <input v-if="r.added" v-model.trim="r.name" aria-label="资源名" maxlength="16" required />
        <span v-else class="grow" :title="r.name">{{ r.name || `资源 ${i + 1}` }}</span>
        <button v-if="r.added" type="button" title="取消添加" @click="rows.splice(i, 1)"><Icon name="minus" /></button>
        <button v-else type="button" :class="{ active: r.delta }" :aria-pressed="r.delta"
          title="切换设值或增减" @click="r.delta = !r.delta; r.value = undefined">{{ r.delta ? '增减' : '设值' }}</button>
        <input type="number" :data-bar="r.indexes[0]" :aria-label="`${r.name} 当前值`" :required="r.added"
          :value="r.value ?? (r.delta ? undefined : r.original)" :placeholder="r.delta ? '±' : '不同'"
          step="any" @input="setNumber($event, r, 'value')" @focus="($event.target as HTMLInputElement).select()" />
        <span>/</span>
        <input type="number" :aria-label="`${r.name} 最大值`" :required="r.added" :value="r.max ?? r.limit"
          placeholder="不同" min="1" max="999999" step="any" @input="setNumber($event, r, 'max')" />
      </div>
      <div class="effects">
        <button v-for="key in keys" :key="key" type="button" :title="effects[key][0]" :aria-label="effects[key][0]"
          :class="{ active: enabled(key), mixed: !(key in toggles) && !enabled(key) && tokens.some(t => t.effects?.includes(key)) }"
          :aria-pressed="enabled(key)" :style="{ '--effect': effects[key][1] }" @click="toggle(key)">
          <Icon :name="key" :size="17" />
        </button>
      </div>
      <label v-for="[key, label] in fields" :key="key">{{ label }}
        <input :data-field="key" :aria-label="label" :maxlength="key === 'mark' ? 16 : 64" :value="current(key)"
          :placeholder="mixed(key) ? '不同' : ''" @input="patch[key] = ($event.target as HTMLInputElement).value" />
      </label>
      <CharacterField v-if="gm && !multi" :api="api" :token="first" @change="patch.identityId = $event" />
      <div class="numbers">
        <label v-for="[key, label, min, max] in numeric.slice(0, 4)" :key="key">{{ label }}
          <input type="number" :value="current(key)" :min="min" :max="max" step="any"
            :placeholder="mixed(key) ? '不同' : ''" @input="setNumber($event, patch, key)" />
        </label>
      </div>
      <div class="row">
        <button v-for="[key, label, icon] in flags.slice(0, gm ? 3 : 1)" :key="key" type="button"
          :class="{ active: current(key), mixed: current(key) === undefined }"
          @click="patch[key] = !current(key)"><Icon :name="icon" :size="15" />{{ label }}</button>
      </div>
      <details>
        <summary>{{ gm ? '光照、视野与先攻' : '光照' }}</summary>
        <div class="numbers">
          <label v-for="[key, label, min, max] in numeric.slice(4, gm ? 9 : 6)" :key="key">{{ label }}
            <input type="number" :value="current(key)" :min="min" :max="max" step="any"
              :placeholder="mixed(key) ? '不同' : ''" @input="setNumber($event, patch, key)" />
          </label>
          <input type="color" aria-label="光源颜色" title="光源颜色" :value="patch.lightColor ?? first.lightColor"
            @input="patch.lightColor = ($event.target as HTMLInputElement).value" />
        </div>
      </details>
      <footer class="row">
        <button type="button" title="复制" @click="$emit('batch', 'copy')"><Icon name="copy" /></button>
        <button type="button" title="删除" class="danger" @click="$emit('batch', 'remove')"><Icon name="trash-2" /></button>
        <button class="primary grow" :disabled="!changed || saving">{{ multi ? `应用到 ${tokens.length} 枚棋子` : '保存修改' }}</button>
      </footer>
    </template>
    <span v-else class="muted">所选棋子含锁定项</span>
  </form>
</template>

<style scoped>
.quick {
  z-index: 6;
  width: min(316px, calc(100% - 12px));
  max-height: calc(100% - 12px);
  overflow: auto;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  padding: 0 12px;
  gap: 5px;
  background: #171d1c;
}
header, footer {
  position: sticky;
  background: #171d1c;
  padding: 7px 0;
  z-index: 1;
}
header { top: 0; border-bottom: 1px solid var(--line); }
footer { bottom: 0; border-top: 1px solid var(--line); }
button { padding: 5px 7px; }
.effects, .numbers, .resource { display: grid; align-items: center; gap: 4px; }
.resource { grid-template-columns: minmax(0, 1fr) auto 25% auto 25%; }
.effects { grid-template-columns: repeat(6, 1fr); margin: 4px 0; }
.effects button { background: #ffffff09; }
.effects button.active { color: var(--effect); box-shadow: inset 0 0 0 1px var(--effect); background: #0e1413; }
.mixed { border-bottom: 2px dashed var(--mint); }
.numbers { grid-template-columns: repeat(3, minmax(0, 1fr)); margin: 4px 0; }
.quick > .numbers { grid-template-columns: repeat(4, minmax(0, 1fr)); }
.numbers label { display: grid; gap: 3px; color: #c8d2d0; font-size: 12px; }
.quick label input { max-width: 72%; }
.numbers label input { max-width: 100%; }
.quick input[type=number] { padding: 3px; font-variant-numeric: tabular-nums; }
summary { cursor: pointer; color: #b4bdbb; padding: 6px 0; }
</style>
