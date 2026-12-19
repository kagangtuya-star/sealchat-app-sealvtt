<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Grid, Piece } from './model'
import Icon from './Icon.vue'

const props = defineProps<{ selected: Piece[]; grid: Grid; touch: boolean }>()
const half = ref(false)
const emit = defineEmits<{ adjust: [value: number, relative?: boolean] }>()
const heights = computed(() => props.selected.map(p => p.elevation || 0))
const common = computed(() => heights.value.every(n => n === heights.value[0]) ? heights.value[0] : undefined)
const title = computed(() => common.value === undefined ? `已选 ${props.selected.length} 枚 · 高度不同` :
  `高度 ${common.value} 格 · ${+(common.value * props.grid.distance).toFixed(2)} ${props.grid.unit}`)
function set(e: Event) {
  const el = e.target as HTMLInputElement
  if (Number.isFinite(el.valueAsNumber)) emit('adjust', el.valueAsNumber, false)
  el.value = common.value?.toString() ?? ''
}
</script>

<template>
  <div class="float row altitude" role="group" aria-label="棋子高度">
    <button title="降低一格 · PageDown" aria-label="降低一格" :disabled="heights.every(n => n <= -100)"
      @click="emit('adjust', $event.shiftKey || half ? -.5 : -1)"><Icon name="arrow-down" :size="17" /></button>
    <label :title="title">高度
      <input type="number" min="-100" max="100" step="0.5" aria-label="棋子高度（格）"
        :value="common" placeholder="不同" @change="set" @focus="($event.target as HTMLInputElement).select()"
        @keydown.enter.prevent="($event.target as HTMLInputElement).blur()" />格
    </label>
    <button title="升高一格 · PageUp" aria-label="升高一格" :disabled="heights.every(n => n >= 100)"
      @click="emit('adjust', $event.shiftKey || half ? .5 : 1)"><Icon name="arrow-up" :size="17" /></button>
    <button v-if="touch" class="half" :aria-pressed="half" title="半格升降" aria-label="半格升降"
      @click="half = !half">½</button>
    <button title="落地归零 · Home" aria-label="落地归零" :disabled="common === 0"
      @click="emit('adjust', 0, false)"><Icon name="rotate-ccw" :size="15" /></button>
  </div>
</template>

<style scoped>
.altitude {
  bottom: calc(var(--edge) + 52px);
  right: calc(var(--edge) + var(--notes, 0px) + 48px);
  padding: 3px;
  z-index: 3;
}
label { display: flex; align-items: center; gap: 4px; font-size: 12px; }
.altitude input[type=number] { width: 56px; padding: 0 2px; appearance: textfield; color: var(--mint); text-align: center; font-variant-numeric: tabular-nums; }
input::-webkit-inner-spin-button, input::-webkit-outer-spin-button { appearance: none; }
button { width: 34px; min-height: 34px; padding: 0; }
button:last-child { border-left: 1px solid var(--line); border-radius: 0; }
.half { font-size: 18px; }
.half[aria-pressed=true] { background: var(--mint); color: #132823; }
@media (pointer: coarse), (max-width: 640px) {
  .altitude { right: calc(var(--edge) + var(--notes, 0px) + 51px); padding: 1px; }
  button { min-height: 40px; width: 39px; touch-action: manipulation; }
  input { font-size: 16px; height: 38px; }
}
@media (max-width: 334px) {
  button { width: 36px; }
  label { gap: 2px; }
  .altitude input[type=number] { width: 54px; }
}
@media (max-height: 399px) {
  main:has(.hud) .altitude { display: none; }
}
</style>
