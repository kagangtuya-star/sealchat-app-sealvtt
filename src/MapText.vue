<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { clamp, type Mark } from './model'
import { fontSize, textLayout } from './markGeometry'
import { noteInk, type Camera } from './render'
import { projection } from './projection'
import { groundHeight, type Terrain } from './terrain'
import Icon from './Icon.vue'

const props = defineProps<{ mark: Mark; cam: Camera; terrain?: Terrain }>()
const emit = defineEmits<{ finish: [cancelled?: boolean]; text: [value: string] }>()
const field = ref<HTMLTextAreaElement>()
const layout = computed(() => {
  const { mark, cam } = props
  const box = textLayout(mark)
  const anchor = projection(cam).project(box, groundHeight(props.terrain, mark.points[0]))
  const inline = cam.pitch === 90 && mark.id && fontSize(mark) * cam.z >= 12 && box.width * cam.z < innerWidth - 24 &&
    box.height * cam.z < innerHeight * 0.6
  const size = inline ? fontSize(mark) * cam.z : clamp(fontSize(mark) * cam.z, 15, 48)
  const scale = size / fontSize(mark)
  const width = inline ? box.width * scale + 2 : clamp(box.width * scale + 20, 164, Math.min(540, innerWidth - 16))
  const height = inline ? box.height * scale + 2 : Math.min(box.height * scale + 4, Math.max(64, innerHeight * 0.4))
  const note = mark.kind === 'note'
  return {
    left: `${inline ? anchor.x : clamp(anchor.x, 8, innerWidth - width - 8)}px`,
    top: `${inline ? anchor.y : clamp(anchor.y, 8, innerHeight - height - 58)}px`,
    transform: inline ? `rotate(${mark.rotation || 0}deg)` : undefined,
    transformOrigin: `${box.pad * scale}px ${(box.pad + fontSize(mark)) * scale}px`,
    width: `${width}px`, height: `${height}px`,
    fontSize: `${size}px`, padding: `${size * 0.4}px`,
    color: note ? noteInk(mark.color) : mark.color,
    background: note ? mark.color : noteInk(mark.color) === '#ffffff' ? '#f3f7f5' : '#11211ff5',
  }
})
function key(e: KeyboardEvent) {
  if (e.isComposing) return
  if (e.key === 'Escape') emit('finish', true)
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
    e.preventDefault()
    emit('finish')
  }
}
onMounted(() => field.value?.focus())
</script>

<template>
  <div class="map-text" :style="layout">
    <textarea ref="field" :aria-label="mark.kind === 'note' ? '编辑便签' : '编辑文字'" maxlength="512" wrap="off"
      :value="mark.text" @input="emit('text', ($event.target as HTMLTextAreaElement).value)"
      @keydown.stop="key" @blur="!($event.relatedTarget as Element | null)?.closest('.strip, .map-text') && emit('finish')" />
    <div class="float row">
      <button title="取消编辑" aria-label="取消编辑" @click="emit('finish', true)"><Icon name="x" :size="16" /></button>
      <button class="primary" title="完成编辑" aria-label="完成编辑" @click="emit('finish')"><Icon name="check" :size="16" /></button>
    </div>
  </div>
</template>

<style scoped>
.map-text {
  position: fixed;
  z-index: 2;
  border-radius: 4px;
  outline: 1.5px solid var(--mint);
  box-shadow: 0 3px 12px #080d0c55;
}
textarea {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  padding: inherit;
  font: 600 1em/1.35 system-ui;
  color: inherit;
  background: transparent;
  border: none;
  outline: none;
  resize: none;
  user-select: text;
}
.row { position: absolute; top: calc(100% + 16px); right: 0; padding: 3px; color: white; }
button { min-height: 26px; width: 30px; padding: 0; }
</style>
