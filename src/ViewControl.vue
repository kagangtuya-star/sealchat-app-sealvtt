<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { defaultView, viewAngles, type View } from './projection'
import type { connection } from './connection'
import type { Backdrop } from './model'
import BackdropEditor from './BackdropEditor.vue'
import Icon from './Icon.vue'

const props = defineProps<{
  view: View; flat: boolean; raised: boolean; change: (patch: Partial<View>, instant?: boolean) => void
  api: ReturnType<typeof connection>; gm: boolean; saved?: Backdrop; quick: boolean; picked: boolean
}>()
const emit = defineEmits<{ preview: [draft?: Backdrop]; fit: []; focus: [] }>()
const editing = ref(false)
const yaw = computed(() => viewAngles(props.view).yaw)
const modes = [
  ['top', '俯视', 'grid-2x2', 45],
  ['tilted', '斜视', 'layers', 45],
  ['isometric', '等距', 'compass', 35],
] as const
const open = ref(false), trigger = ref<HTMLButtonElement>(), panel = ref<HTMLElement>()
function outside(e: PointerEvent) {
  if (e.composedPath().includes(panel.value!) || e.composedPath().includes(trigger.value!)) return
  if (e.target instanceof HTMLCanvasElement) e.stopPropagation()
  toggle(false)
}
function escape(e: KeyboardEvent) {
  if (e.key !== 'Escape') return
  e.stopImmediatePropagation()
  toggle(false)
  trigger.value?.focus()
}
function toggle(value: boolean) {
  open.value = value
  if (value) {
    window.addEventListener('pointerdown', outside, true)
    window.addEventListener('keydown', escape, true)
  } else {
    editing.value = false
    window.removeEventListener('pointerdown', outside, true)
    window.removeEventListener('keydown', escape, true)
  }
}
function rotate(n: number) {
  props.change({ turn: (props.view.turn + n + 4) % 4 })
}
onBeforeUnmount(() => toggle(false))
</script>

<template>
  <div v-if="quick && !open && !flat && !raised && view.mode !== 'top'" class="float row camera-quick"
    role="group" aria-label="快捷视角">
    <button title="左转 90°" aria-label="左转 90°" @click="rotate(-1)"><Icon name="rotate-ccw" /></button>
    <button title="右转 90°" aria-label="右转 90°" @click="rotate(1)"><Icon name="rotate-cw" /></button>
    <button v-if="picked" title="聚焦选中棋子" aria-label="聚焦选中棋子" @click="emit('focus')"><Icon name="focus" /></button>
    <button title="查看全图" aria-label="查看全图" @click="emit('fit')"><Icon name="maximize" /></button>
  </div>
  <button ref="trigger" class="view-trigger" :class="{ raised, active: open || (!flat && view.mode !== 'top') }"
    :aria-expanded="open" aria-label="沙盘视角" title="沙盘视角 · V" @click="toggle(!open)">
    <Icon name="compass" :size="19" />
  </button>
  <section v-if="open" class="float view-popup" ref="panel" aria-label="沙盘视角设置" @keydown.stop>
    <header class="row">
      <button v-if="editing" title="返回视角设置" @click="editing = false"><Icon name="chevron-left" :size="16" /></button>
      <strong class="grow">{{ editing ? '场景背景' : '沙盘视角' }}</strong>
      <small v-if="flat">编辑中 · 暂用俯视</small>
      <button v-if="!editing" title="重置视角" aria-label="重置视角" @click="change(defaultView())"><Icon name="rotate-ccw" :size="15" /></button>
      <button title="关闭" aria-label="关闭视角设置" @click="toggle(false)"><Icon name="x" :size="16" /></button>
    </header>
    <BackdropEditor v-if="editing && gm" :api="api" :saved="saved" @preview="emit('preview', $event)"
      @done="editing = false; change({ backdrop: true })" />
    <template v-else>
      <div class="modes">
        <button v-for="[mode, label, icon, pitch] in modes" :key="mode" :aria-pressed="view.mode === mode"
          :class="{ active: view.mode === mode }" @click="change(mode === 'top' ? { mode } : { mode, pitch, turn: 0 })">
          <Icon :name="icon" :size="16" />{{ label }}
        </button>
      </div>
      <template v-if="view.mode !== 'top'">
        <div class="rotation">
          <button title="向左旋转 90° · [" aria-label="向左旋转" @click="rotate(-1)"><Icon name="rotate-ccw" /></button>
          <output><Icon name="arrow-up" :size="15" :style="{ transform: `rotate(${yaw}deg)` }" />{{ yaw }}°</output>
          <button title="向右旋转 90° · ]" aria-label="向右旋转" @click="rotate(1)"><Icon name="rotate-cw" /></button>
        </div>
        <label>仰角<input type="range" min="25" max="70" :value="view.pitch" aria-label="仰角"
          @input="change({ pitch: ($event.target as HTMLInputElement).valueAsNumber }, true)" />
          <output>{{ view.pitch }}°</output>
        </label>
        <label>立体墙与门窗<input type="checkbox" :checked="view.walls" @change="change({ walls: !view.walls })" /></label>
        <label>轻量底座<input type="checkbox" :checked="view.lightBase" @change="change({ lightBase: !view.lightBase })" /></label>
        <label>前景遮挡淡化<input type="checkbox" :checked="view.cutaway" @change="change({ cutaway: !view.cutaway })" /></label>
      </template>
      <label>角色对白气泡<input type="checkbox" :checked="view.bubbles" @change="change({ bubbles: !view.bubbles })" /></label>
      <div class="row backdrop">
        <label class="grow">显示桌外背景<input type="checkbox" :checked="view.backdrop" @change="change({ backdrop: !view.backdrop })" /></label>
        <button v-if="gm" title="编辑场景背景" aria-label="编辑场景背景" @click="editing = true"><Icon name="image" :size="17" /></button>
      </div>
    </template>
  </section>
</template>

<style scoped>
.camera-quick {
  right: calc(var(--edge) + var(--notes, 0px) + 51px); bottom: var(--edge);
  z-index: 2; padding: 1px;
}
.camera-quick button { width: 41px; min-height: 40px; touch-action: manipulation; }
.camera-quick button:nth-child(3) { border-left: 1px solid var(--line); border-radius: 0; }
.view-popup {
  right: calc(var(--edge) + var(--notes, 0px)); bottom: calc(var(--edge) + 54px);
  z-index: 6; width: min(268px, 100% - var(--notes, 0px) - 2 * var(--edge));
  max-height: calc(100dvh - 78px); overflow: auto; padding: 9px 12px;
}
header { gap: 2px; margin-bottom: 6px; }
header button { padding: 5px; }
.backdrop { border-top: 1px solid var(--line); margin-top: 4px; padding-top: 4px; gap: 10px; }
.backdrop button { background: #ffffff0f; color: var(--mint); }
small { color: var(--mint); }
.modes, .rotation { display: grid; grid-template-columns: repeat(3, 1fr); gap: 3px; }
.modes { padding: 3px; border-radius: 6px; background: #0e1413; }
.modes button { padding: 6px 2px; gap: 5px; }
.rotation { align-items: center; margin: 6px 0; }
label { display: flex; align-items: center; justify-content: space-between; min-height: 36px; gap: 8px; }
input[type=range] { flex: 1; min-width: 60px; }
output { font-variant-numeric: tabular-nums; display: flex; gap: 4px; align-items: center; justify-content: center; min-width: 32px; }
output svg { color: var(--mint); }
@media (pointer: coarse), (max-width: 640px) {
  .view-popup { width: min(310px, 100% - var(--notes, 0px) - 2 * var(--edge)); }
  .view-trigger, .view-popup button { min-width: 42px; min-height: 42px; touch-action: manipulation; }
  .view-popup label { min-height: 42px; }
  .view-popup input[type=range] { height: 34px; }
}
@media (max-height: 475px) and (min-width: 550px) {
  .view-popup:not(:has(fieldset)) { width: min(480px, 100% - var(--notes, 0px) - 2 * var(--edge)); display: grid; padding-block: 5px;
    grid-template-columns: 1fr 1fr; column-gap: 12px; align-items: center; }
  header, .modes, .backdrop { grid-column: 1 / -1; }
  header, .rotation { margin: 0; }
  .view-popup .backdrop { margin-top: 0; }
}
@media (prefers-reduced-motion: no-preference) {
  .view-popup { animation: open .14s ease-out; }
  @keyframes open { from { opacity: 0; translate: 0 5px; } }
}
</style>
