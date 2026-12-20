<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { maxTokenTilt, type Grid, type Piece } from './model'
import Icon from './Icon.vue'

type Axis = 'rotation' | 'tilt' | 'elevation'
const props = defineProps<{ selected: Piece[]; grid: Grid; axis: Axis; raised: boolean; small: boolean; narrow: boolean }>()
const emit = defineEmits<{ pick: [axis: Axis]; adjust: [axis: Axis, value: number, relative?: boolean] }>()
const fields = {
  elevation: { name: '高度', icon: 'layers', unit: '格', steps: [1, .5], limit: 100 },
  rotation: { name: '朝向', icon: 'rotate-cw', unit: '°', steps: [15, 45, 90, 5], limit: Infinity },
  tilt: { name: '仰角', icon: 'move-vertical', unit: '°', steps: [5, 15, 45], limit: maxTokenTilt },
}
const options = computed<Axis[]>(() => props.raised ? ['elevation', 'rotation', 'tilt'] : ['rotation', 'tilt'])
const field = computed(() => fields[props.axis])
const indexes = ref({ elevation: 0, rotation: 0, tilt: 0 })
const step = computed(() => field.value.steps[indexes.value[props.axis]])
const root = ref<HTMLElement>(), picker = ref<HTMLButtonElement>()
const open = ref(false), expanded = ref(false)
function common(axis: Axis) {
  const values = props.selected.map(t => axis === 'rotation' ? ((t.rotation % 360) + 360) % 360 : t[axis] || 0)
  return values.every(v => v === values[0]) ? values[0] : undefined
}
const value = computed(() => common(props.axis))
const title = computed(() => value.value === undefined ? `已选 ${props.selected.length} 枚 · ${field.value.name}不同` :
  props.axis === 'elevation' ? `高度 ${value.value} 格 · ${+(value.value * props.grid.distance).toFixed(2)} ${props.grid.unit}` :
    `${field.value.name} ${value.value}°`)
function set(e: Event) {
  const input = e.target as HTMLInputElement
  if (Number.isFinite(input.valueAsNumber)) emit('adjust', props.axis, input.valueAsNumber, false)
  input.value = value.value?.toString() ?? ''
}
function close() {
  open.value = expanded.value = false
  stop()
}
function outside(e: PointerEvent) {
  if (!root.value?.contains(e.target as Node)) close()
}
function escape(e: KeyboardEvent) {
  if (e.key !== 'Escape' || !(open.value || expanded.value)) return
  e.stopImmediatePropagation()
  if (open.value) { open.value = false; picker.value?.focus() }
  else close()
}
let repeat: ReturnType<typeof setTimeout> | undefined
function stop() { clearTimeout(repeat); repeat = undefined }
function nudge(dir: number, fine = false) {
  emit('adjust', props.axis, dir * (fine ? props.axis === 'elevation' ? .5 : 5 : step.value))
}
function hold(e: PointerEvent, dir: number) {
  if (e.button || !e.isPrimary || repeat) return
  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  let repeated = false
  const again = () => { repeated = true; nudge(dir, e.shiftKey); repeat = setTimeout(again, 95) }
  repeat = setTimeout(again, 320)
  const target = e.currentTarget as HTMLElement
  function release(end: PointerEvent) {
    if (end.pointerId !== e.pointerId) return
    if (end.type === 'pointerup' && repeat && !repeated) nudge(dir, e.shiftKey)
    stop()
    target.removeEventListener('pointerup', release)
    target.removeEventListener('lostpointercapture', release)
  }
  target.addEventListener('pointerup', release)
  target.addEventListener('lostpointercapture', release)
}
watch(() => [props.axis, props.small, props.selected.map(t => t.id).join(',')].join(':'), () => {
  stop()
  open.value = false
})
onMounted(() => {
  window.addEventListener('pointerdown', outside, true)
  window.addEventListener('keydown', escape, true)
  window.addEventListener('blur', close)
})
onBeforeUnmount(() => {
  stop()
  window.removeEventListener('pointerdown', outside, true)
  window.removeEventListener('keydown', escape, true)
  window.removeEventListener('blur', close)
})
</script>

<template>
  <div ref="root" class="float row altitude" :class="{ narrow: narrow && expanded }" role="group" aria-label="棋子姿态">
    <button v-if="small && !expanded" title="棋子姿态" aria-label="展开棋子姿态" @click="expanded = true">
      <Icon :name="field.icon" />
    </button>
    <template v-else>
      <button ref="picker" class="picker" :aria-expanded="open" title="切换棋子姿态" @click="open = !open">
        {{ field.name }}<Icon name="chevron-up" :size="13"/>
      </button>
      <div v-if="open" class="float choices">
        <button v-for="key in options" :key="key" :aria-pressed="axis === key" @click="emit('pick', key); open = false; picker?.focus()">
          <Icon :name="fields[key].icon" :size="16"/>{{ fields[key].name }}
          <span>{{ common(key) === undefined ? '不同' : `${common(key)}${fields[key].unit}` }}</span>
        </button>
      </div>
      <template v-for="dir in [-1, 1]" :key="dir">
        <label v-if="dir === 1" :title="title">
          <input :key="axis" type="number" step="any" :aria-label="`棋子${field.name}（${field.unit}）`"
            :value="value" placeholder="不同" @change="set" @focus="($event.target as HTMLInputElement).select()"
            @keydown.enter.prevent="($event.target as HTMLInputElement).blur()" />{{ field.unit }}
        </label>
        <button :title="`${dir < 0 ? '减少' : '增加'}${field.name}`" :aria-label="`${dir < 0 ? '减少' : '增加'}${field.name}`"
          :disabled="selected.every(t => dir * (t[axis] || 0) >= field.limit)"
          @pointerdown="hold($event, dir)" @pointercancel="stop"
          @click="!$event.detail && nudge(dir, $event.shiftKey)">
          <Icon :name="axis === 'rotation' ? dir < 0 ? 'rotate-ccw' : 'rotate-cw' : dir < 0 ? 'arrow-down' : 'arrow-up'" :size="17"/>
        </button>
      </template>
      <button title="切换步长" aria-label="切换步长" class="step" @click="indexes[axis] = (indexes[axis] + 1) % field.steps.length">
        {{ axis === 'elevation' ? step === 1 ? '1' : '½' : `${step}°` }}
      </button>
      <button class="reset" :title="`重置${field.name}`" :aria-label="`重置${field.name}`" :disabled="value === 0"
        @click="emit('adjust', axis, 0, false)"><Icon name="rotate-ccw" :size="15"/></button>
    </template>
  </div>
</template>

<style scoped>
.altitude {
  bottom: calc(var(--edge) + 52px);
  right: calc(var(--edge) + var(--notes, 0px) + 49px);
  padding: 2px;
  z-index: 3;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.altitude.narrow { right: calc(var(--edge) + var(--notes, 0px)); bottom: calc(var(--edge) + 102px); }
button { width: 35px; min-height: 35px; padding: 0; touch-action: none; }
.picker { width: 54px; gap: 2px; }
.choices { position: absolute; bottom: calc(100% + 5px); left: 0; }
.choices button { display: flex; width: 134px; padding: 0 9px; }
.choices span { margin-left: auto; }
.choices [aria-pressed=true] { background: #203b34; color: var(--mint); }
label { display: flex; align-items: center; gap: 3px; }
.altitude input[type=number] { width: 56px; max-width: none; padding: 0 2px; appearance: textfield; color: var(--mint); text-align: center; }
input::-webkit-inner-spin-button, input::-webkit-outer-spin-button { appearance: none; }
.reset { border-left: 1px solid var(--line); border-radius: 0; }
.step { color: var(--mint); }
@media (pointer: coarse), (max-width: 640px), (max-height: 475px) {
  button { width: 44px; min-height: 44px; }
  input { font-size: 16px; height: 40px; }
  .altitude { padding: 1px; }
}
</style>
