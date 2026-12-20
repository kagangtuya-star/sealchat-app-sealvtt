<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { clamp, maxTokenTilt } from './model'
import type { Pose } from './projection'
import Icon from './Icon.vue'

type Field = 'rotation' | 'tilt'
const fields = ['rotation', 'tilt'] as const
const props = defineProps<{ pose: Pose; pitch: number; width: number; height: number; touch: boolean; dragging: boolean; axis: string }>()
const emit = defineEmits<{
  adjust: [field: Field, value: number, relative: boolean, source: 'drag' | 'step']
  finish: [cancel: boolean]
  wheel: [event: WheelEvent]
}>()
const drag = ref<{ id: number; field: Field; x: number; y: number; angle: number; tilt: number; moved: boolean; track: boolean }>()
const open = ref(false)
const rail = ref<HTMLElement>()
const railHeight = computed(() => Math.min(240, props.height - 82))
const tickTop = (angle: number) => `${50 - angle * 50 / maxTokenTilt}%`
const railStyle = computed(() => {
  const { foot, radius } = props.pose
  const x = foot.x + radius + 72
  return { left: `${clamp(x < props.width - 32 ? x : foot.x - radius - 72, 34, props.width - 34)}px`,
    top: `${clamp(foot.y - railHeight.value / 2, 40, props.height - railHeight.value - 24)}px`, height: `${railHeight.value}px` }
})
function outside(e: PointerEvent) {
  if (!rail.value?.contains(e.target as Node)) open.value = false
}
function escape(e: KeyboardEvent) {
  if (e.key !== 'Escape' || !open.value || props.dragging) return
  e.stopImmediatePropagation()
  open.value = false
}
watch(open, value => {
  if (value) {
    window.addEventListener('pointerdown', outside, true)
    window.addEventListener('keydown', escape, true)
  } else detach()
})
function detach() {
  window.removeEventListener('pointerdown', outside, true)
  window.removeEventListener('keydown', escape, true)
}
watch(() => props.pose.t.id, () => { open.value = false })
watch(() => props.axis, axis => { if (axis !== 'tilt') open.value = false })
const squash = computed(() => Math.sin(props.pitch * Math.PI / 180))
const positions = computed(() => {
  const { radius, foot } = props.pose
  const half = props.touch ? 22 : 16
  if (radius < half * .8 || foot.x < 0 || foot.x > props.width || foot.y < 0 || foot.y > props.height) return
  const y = clamp(foot.y + (radius + half) * squash.value * .65, half, props.height - half)
  const offset = radius * .85 + half + 3
  const left = Math.max(half, foot.x - offset), right = Math.min(props.width - half, foot.x + offset)
  if (Math.min(foot.x - left, right - foot.x) < half + radius * .6) return
  return { rotation: { left: `${left}px`, top: `${y}px` }, tilt: { left: `${right}px`, top: `${y}px` } }
})
const readout = ref({ left: '', top: '' })
function angle(e: PointerEvent) {
  const { foot } = props.pose
  return Math.atan2((e.clientY - foot.y) / squash.value, e.clientX - foot.x) * 180 / Math.PI
}
function start(e: PointerEvent, field: Field, track = false) {
  if (drag.value || e.button || !e.isPrimary) return
  emit('adjust', field, 0, true, 'drag')
  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  drag.value = { id: e.pointerId, field, x: e.clientX, y: e.clientY, angle: angle(e), moved: track, track, tilt: props.pose.t.tilt || 0 }
  if (track) move(e)
}
function move(e: PointerEvent) {
  const d = drag.value
  if (!d || e.pointerId !== d.id) return
  if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6) return
  d.moved = true
  readout.value = { left: `${clamp(e.clientX, 34, props.width - 34)}px`, top: `${Math.max(17, e.clientY - 48)}px` }
  if (d.field === 'rotation') {
    emit('adjust', d.field, Math.round(angle(e) - d.angle), true, 'drag')
  } else {
    const raw = d.track && rail.value ? maxTokenTilt * (1 - 2 * (e.clientY - rail.value.getBoundingClientRect().top) / railHeight.value) :
      d.tilt + (d.y - e.clientY) * (e.shiftKey ? .25 : 1)
    const nearest = Math.round(raw / 90) * 90
    const value = Math.round(clamp(!e.shiftKey && Math.abs(raw - nearest) <= 4 ? nearest : raw, -maxTokenTilt, maxTokenTilt))
    emit('adjust', d.field, value - d.tilt, true, 'drag')
  }
}
function end(e: PointerEvent, cancel: boolean) {
  if (drag.value?.id !== e.pointerId) return
  if (!cancel && !drag.value.moved && drag.value.field === 'tilt') open.value = true
  emit('finish', cancel || !drag.value.moved)
  drag.value = undefined
}
watch(() => props.dragging, active => { if (!active) drag.value = undefined })
onBeforeUnmount(() => { detach(); if (drag.value) emit('finish', true) })
</script>

<template>
  <template v-if="positions">
    <button v-for="key in fields" :key="key" class="grip" :class="{ touch, active: drag?.field === key, dim: drag && drag.field !== key }"
      :style="positions[key]" :title="key === 'rotation' ? '旋转朝向' : '调整仰角'" :aria-label="key === 'rotation' ? '旋转朝向' : '调整仰角'"
      @pointerdown.prevent="start($event, key)" @pointermove="move" @pointerup="end($event, false)"
      @pointercancel="end($event, true)" @lostpointercapture="end($event, true)" @wheel.prevent="emit('wheel', $event)"
      @click="!$event.detail && emit('adjust', key, key === 'rotation' ? 15 : 5, true, 'step')">
      <Icon :name="key === 'rotation' ? 'rotate-cw' : 'move-vertical'" :size="17" />
    </button>
    <div v-if="open || drag?.field === 'tilt'" ref="rail" class="rail" :style="railStyle"
      role="slider" tabindex="0" aria-label="棋子仰角" :aria-valuemin="-maxTokenTilt" :aria-valuemax="maxTokenTilt" aria-orientation="vertical"
      :aria-valuenow="pose.t.tilt || 0" @pointerdown.prevent="start($event, 'tilt', true)" @pointermove="move"
      @pointerup="end($event, false)" @pointercancel="end($event, true)" @lostpointercapture="end($event, true)"
      @keydown.up.prevent.stop="emit('adjust', 'tilt', 1, true, 'step')" @keydown.down.prevent.stop="emit('adjust', 'tilt', -1, true, 'step')">
      <output>{{ Math.round(pose.t.tilt || 0) }}°</output>
      <span v-for="tick in [maxTokenTilt,90,0,-90,-maxTokenTilt]" :key="tick" :style="{ top: tickTop(tick) }">{{ tick }}</span>
      <i :style="{ top: tickTop(pose.t.tilt || 0) }" />
    </div>
    <output v-if="drag?.moved && drag.field === 'rotation'" :style="readout">{{ Math.round(pose.t.rotation) }}°</output>
  </template>
</template>

<style scoped>
.grip, output { position: fixed; transform: translate(-50%, -50%); }
button.grip { width: 32px; height: 32px; padding: 0; border-radius: 50%; background: transparent; touch-action: none; cursor: grab; }
.grip.touch { width: 44px; height: 44px; }
.grip::before {
  content: ''; position: absolute; inset: 50% auto auto 50%; transform: translate(-50%, -50%);
  width: 27px; height: 27px; border-radius: 50%; background: #121b1bd9; border: 1px solid #ffffff52; z-index: -1;
}
.grip:is(:hover, .active) { color: var(--mint); }
.grip:is(:hover, .active)::before { border-color: var(--mint); background: #163e35; }
.grip.active { cursor: grabbing; }
.dim { opacity: .35; }
output { z-index: 5; pointer-events: none; padding: 4px 8px; background: #101c1bf2; color: var(--mint); border-radius: 5px; font-variant-numeric: tabular-nums; }
.rail { position: fixed; z-index: 4; width: 58px; transform: translateX(-50%); touch-action: none; cursor: ns-resize; }
.rail::before { content: ''; position: absolute; inset: -12px 0; background: #101c1bee; border: 1px solid #ffffff38; border-radius: 8px; }
.rail::after { content: ''; position: absolute; left: 15px; height: 100%; width: 2px; background: #81938f; }
.rail span { position: absolute; right: 7px; font-size: 11px; transform: translateY(-50%); }
.rail i { position: absolute; left: 9px; margin: 0; width: 14px; height: 14px; background: var(--mint); z-index: 1; border-radius: 50%; transform: translateY(-50%); }
.rail output { position: absolute; top: -24px; left: 50%; font-size: 13px; }
</style>
