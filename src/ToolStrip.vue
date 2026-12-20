<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { choices, toolIcons, tools } from './interaction'
import { clamp } from './model'
import Icon from './Icon.vue'

const props = defineProps<{ tool: string; mode: string; selected: boolean; layerSelected: boolean; combat: boolean; compact: boolean }>()
defineEmits(['choose', 'close', 'remove', 'finish'])
const strip = ref<HTMLElement>()
const expanded = ref(!props.compact)
const settings = computed(() => props.selected || ['light', 'fog', 'wall', 'terrain'].includes(props.tool) || (['brush', 'cone', 'grid', 'weather'].includes(props.tool)
  && !['moveMark', 'erase'].includes(props.mode)))
const position = ref<{ left: string; top: string }>()
let drag: { dx: number; dy: number } | undefined
function place(x: number, y: number) {
  const el = strip.value!
  position.value = {
    left: `${clamp(x, 6, innerWidth - el.offsetWidth - 6)}px`,
    top: `${clamp(y, 6, innerHeight - el.offsetHeight - 6)}px`,
  }
}
function constrain() {
  if (!strip.value || !position.value) return
  const { left, top } = strip.value.getBoundingClientRect()
  place(left, top)
}
function start(e: PointerEvent) {
  if (e.button !== 0) return
  const { left, top } = strip.value!.getBoundingClientRect()
  drag = { dx: e.clientX - left, dy: e.clientY - top }
  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
}
watch(() => [props.tool, props.selected, props.compact], () => {
  expanded.value = props.mode === 'repair' || props.tool === 'terrain' || !props.compact
}, { immediate: true })
watch(() => props.layerSelected, selected => { if (selected) expanded.value = false })
const observer = new ResizeObserver(constrain)
onMounted(() => {
  observer.observe(strip.value!)
  window.addEventListener('resize', constrain)
})
onBeforeUnmount(() => {
  observer.disconnect()
  window.removeEventListener('resize', constrain)
})
</script>

<template>
  <section ref="strip" class="float strip" :class="{ placed: position, 'below-combat': combat, drawing: tool === 'brush', walls: tool === 'wall', templates: tool === 'cone', terrain: tool === 'terrain' }" :style="position">
    <div class="row">
      <button class="grip" title="移动工具条" aria-label="移动工具条" @pointerdown="start"
        @pointermove="drag && place($event.clientX - drag.dx, $event.clientY - drag.dy)"
        @lostpointercapture="drag = undefined"><Icon name="grip" /></button>
      <div v-if="choices[tool]" class="strip-options" role="toolbar" :aria-label="tools.find(t => t[0] === tool)?.[2]">
        <button v-for="[key, label] in choices[tool]" :key="key" :class="{ active: mode === key }"
          :title="label" :aria-label="label" :aria-pressed="mode === key" @click="$emit('choose', key)">
          <Icon :name="toolIcons[key]" />
        </button>
        <button v-if="mode === 'polygon' || mode.endsWith('Poly')" title="闭合多边形" aria-label="闭合多边形" @click="$emit('finish')">
          <Icon name="check" />
        </button>
        <button v-if="mode === 'wallPath'" title="结束连续画墙" aria-label="结束连续画墙" @click="$emit('finish')">
          <Icon name="check" />
        </button>
      </div>
      <slot name="actions" />
      <button v-if="selected" title="删除选中绘图" aria-label="删除选中绘图" class="danger" @click="$emit('remove')"><Icon name="trash-2" /></button>
      <button v-if="settings" title="工具选项" aria-label="工具选项" :class="{ toggled: expanded }"
        :aria-expanded="expanded" @click="mode === 'repair' ? $emit('choose', 'selectLayer') : expanded = !expanded"><Icon name="sliders-horizontal" :size="16" /></button>
      <button title="关闭工具" aria-label="关闭工具" @click="$emit('close')"><Icon name="x" :size="16" /></button>
    </div>
    <slot name="selection" />
    <div v-if="settings && expanded" class="strip-settings"><slot /></div>
  </section>
</template>

<style scoped>
.strip {
  top: 74px;
  left: calc((100% - var(--notes)) / 2);
  transform: translateX(-50%);
  width: max-content;
  color: #d6e1de;
  background: #171e1dfc;
  max-width: calc(100% - var(--notes) - 16px);
  max-height: calc(100% - 88px);
  z-index: 3;
  overflow: auto;
}
.strip.placed { transform: none; }
.strip .row, .strip-options { gap: 2px; justify-content: center; flex-wrap: wrap; }
.strip-options { display: flex; min-width: 0; flex: 1; }
.strip .row { justify-content: flex-end; }
.strip button { width: 31px; min-height: 30px; padding: 0; }
.strip button.active, .strip button.active:hover { color: #132823; background: var(--mint); }
.strip button.toggled { color: var(--mint); }
.strip .grip { cursor: grab; touch-action: none; color: #a5b5b1; width: 21px; margin-right: auto; }
.grip:active { cursor: grabbing; }
.strip-settings {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 3px 8px;
  max-width: 400px;
  padding: 4px 4px 0;
  margin: 4px auto 0;
  border-top: 1px solid var(--line);
}
.strip-settings:has(.grid-fields, .weather-fields) { max-width: 484px; }
.terrain .strip-options { flex: 1 1 auto; }
@media (min-width: 881px) {
  .terrain:not(.placed) { left: 76px; transform: none; max-width: calc(100% - var(--notes) - 84px); }
}
:global(main.compact .strip) { max-height: min(42dvh, calc(100% - 120px)); }
:global(main.compact:not(.top-open) .strip:not(.placed, .below-combat)) {
  top: var(--edge);
  left: calc((100% - var(--notes) + 56px) / 2);
  max-width: calc(100% - var(--notes) - 72px);
}
@media (max-width: 880px) {
  .strip.below-combat { max-height: calc(100% - 128px); }
  .strip:not(.placed) { top: 58px; }
  .strip.below-combat:not(.placed) { top: 116px; }
  .strip button { width: 30px; }
}
@media (max-width: 635px) {
  :is(.walls, .templates) .strip-options { flex: 1 1 100%; order: 1; }
  .strip button { width: 28px; }
  .drawing .strip-options { display: grid; grid-template-columns: repeat(6, 1fr); justify-items: center; }
  .strip-settings { gap: 3px 6px; padding-inline: 0; }
}
@media (max-width: 425px) {
  .terrain .strip-options { order: 1; flex-basis: 100%; }
  .drawing .strip-options { grid-template-columns: repeat(6, minmax(22px, 1fr)); }
  .drawing .strip-options button { width: 100%; }
}
</style>
