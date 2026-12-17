<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { connection } from './connection'
import { clamp, walls, type Point, type State } from './model'
import { detectGaps, type Gap } from './wallRepair'
import Icon from './Icon.vue'

const props = defineProps<{
  api: ReturnType<typeof connection>; state: State; cam: Point & { z: number }; scope: string[]
}>()
const emit = defineEmits(['close', 'focus'])
const limit = ref(5), tees = ref(true), scoped = ref(!!props.scope.length), busy = ref(false)
const active = ref(''), overrides = ref(new Map<string, boolean>())
const gaps = computed(() => {
  const detected = detectGaps(props.state.scene.marks, props.state.board, limit.value, tees.value)
  if (!scoped.value) return detected
  const ids = new Set(props.scope)
  return detected.filter(g => g.ends.every(e => ids.has(e.wall.id)))
})
watch(() => props.state.scene.marks.filter(m => walls.includes(m.kind)).map(m => `${m.id}:${m.version}`).join(','), () => {
  overrides.value.clear()
  active.value = ''
})
const current = computed(() => gaps.value.find(g => g.key === active.value) || gaps.value[0])
const position = computed(() => gaps.value.indexOf(current.value))
const included = (g: Gap) => overrides.value.get(g.key) ?? !g.review
const selected = computed(() => gaps.value.filter(included))
const pending = computed(() => gaps.value.filter(g => g.review && !overrides.value.has(g.key)).length)
function toggle(g: Gap) {
  const enabled = !included(g)
  if (enabled) {
    const keys = new Set(g.ends.map(e => e.key))
    for (const other of gaps.value)
      if (other !== g && other.ends.some(e => keys.has(e.key))) overrides.value.set(other.key, false)
  }
  overrides.value.set(g.key, enabled)
}
function locate(step: number) {
  const list = gaps.value
  const g = list[(position.value + step + list.length) % list.length]
  if (!g) return
  active.value = g.key
  emit('focus', g.point, Math.max(props.cam.z, Math.min(6, 32 / g.size)))
}
function setLimit(event: Event) {
  const input = event.target as HTMLInputElement
  if (Number.isFinite(input.valueAsNumber)) limit.value = clamp(input.valueAsNumber, 0.1, 100)
  input.value = String(limit.value)
}
async function apply() {
  if (busy.value || !selected.value.length) return
  const keys = selected.value.map(g => g.key)
  busy.value = true
  try {
    const result = await props.api.update({ op: 'repairWalls', revision: props.state.revision,
      limit: limit.value, tees: tees.value, keys })
    if (result) props.api.tell(`已愈合 ${keys.length} 处接缝`)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <section class="repair" aria-label="接缝检测">
    <div>
      <button title="返回墙体选项" aria-label="返回墙体选项" @click="emit('close')"><Icon name="chevron-left" /></button>
      <strong>接缝检测</strong>
      <label v-if="scope.length"><input v-model="scoped" type="checkbox" />仅选区</label>
      <label><input v-model="tees" type="checkbox" />T 形接缝</label>
    </div>
    <div>
      <span>阈值</span>
      <input v-model.number="limit" type="range" min="1" max="30" step="1" aria-label="检测阈值" />
      <input type="number" min="0.1" max="100" step="0.1" aria-label="阈值像素" :value="limit"
        @change="setLimit" @keydown.enter="($event.target as HTMLInputElement).blur()" />px
    </div>
    <div v-if="current">
      <button title="上一处" aria-label="上一处" @click="locate(-1)"><Icon name="chevron-left" /></button>
      <button class="where" title="定位当前接缝" @click="locate(0)">
        {{ position + 1 }}/{{ gaps.length }} · {{ current.kind }} {{ +current.size.toFixed(2) }} px
      </button>
      <button title="下一处" aria-label="下一处" @click="locate(1)"><Icon name="chevron-right" /></button>
      <button class="choice" :aria-pressed="included(current)" @click="toggle(current)">
        <Icon :name="included(current) ? 'square-check' : 'square'" :size="15" />{{ included(current) ? '已选' : '选入' }}
      </button>
    </div>
    <div aria-live="polite">
      <span v-if="!gaps.length">未发现接缝</span>
      <template v-else>
        <span class="safe">已选 {{ selected.length }}</span>
        <span class="review">待确认 {{ pending }}</span>
      </template>
      <button class="heal" :disabled="busy || !selected.length" @click="apply">
        <Icon name="magnet" :size="15" />{{ busy ? '愈合中' : `愈合 ${selected.length} 处` }}
      </button>
    </div>
  </section>
  <Teleport to="main">
    <svg class="gap-overlay" width="100%" height="100%" aria-hidden="true">
      <g v-for="g in gaps" :key="g.key" :transform="`translate(${cam.x + g.point.x * cam.z} ${cam.y + g.point.y * cam.z})`"
        :class="{ safe: included(g), review: !included(g) && !overrides.has(g.key), excluded: overrides.get(g.key) === false }">
        <line v-for="e in g.ends" :key="e.key" :x1="(e.p.x - g.point.x) * cam.z" :y1="(e.p.y - g.point.y) * cam.z"
          x2="0" y2="0" stroke="currentColor" stroke-width="3" stroke-dasharray="4 2" />
        <circle v-if="g === current" r="13" stroke="white" stroke-width="2" fill="none" />
        <path :d="g.review ? 'M0 -10L10 0L0 10L-10 0Z' : 'M-8 0a8 8 0 1 0 16 0a8 8 0 1 0 -16 0'"
          stroke="currentColor" stroke-width="3" fill="#10201dcc" />
        <circle r="13" fill="transparent" class="hit" @click="g.key === active ? toggle(g) : active = g.key" />
      </g>
    </svg>
  </Teleport>
</template>

<style scoped>
.repair { width: 340px; max-width: 100%; min-width: 0; font-size: 12px; font-variant-numeric: tabular-nums; }
.repair > div, label { display: flex; align-items: center; gap: 5px; }
.repair > div { min-height: 33px; flex-wrap: wrap; }
.repair > div:last-child { border-top: 1px solid var(--line); padding-top: 5px; margin-top: 3px; }
strong { margin-right: auto; font-size: 13px; }
input { accent-color: var(--mint); min-height: 24px; margin: 0; }
input[type=range] { flex: 1; width: 60px; }
input[type=number] { width: 62px; padding: 3px; text-align: right; }
.repair button { min-height: 28px; padding: 3px; gap: 4px; }
.where { flex: 1; white-space: normal; overflow-wrap: anywhere; }
.choice[aria-pressed=true], .safe { color: var(--mint); }
.review { color: #ffca72; }
.repair .heal { margin-left: auto; background: var(--mint); color: #122722; font-weight: 600; padding-inline: 9px; }
.repair .heal:hover:not(:disabled) { background: #a0efd6; }
.gap-overlay { position: fixed; inset: 0; pointer-events: none; filter: drop-shadow(0 1px 2px #000); }
.excluded { color: #ccd4d2; opacity: .55; }
.hit { pointer-events: all; cursor: pointer; }
</style>
