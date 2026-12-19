<script setup lang="ts">
import { computed } from 'vue'
import { backdropUrl } from './assets'
import { defaultBackdrop, type Backdrop, type Board } from './model'
import { projection, type Camera } from './projection'

const props = defineProps<{ board: Board; cam: Camera; backdrop?: Backdrop }>()
const material = defaultBackdrop()
const bg = computed(() => props.backdrop ?? (props.cam.pitch < 90 ? material : undefined))
// Move the surrounding images by a fraction of the camera displacement, never past their overscan.
const offset = computed(() => {
  const { cam, board } = props
  const mid = projection(cam).project({ x: board.width / 2, y: board.height / 2 })
  const strength = (bg.value?.parallax || 0) * 5
  const yaw = cam.yaw * Math.PI / 180
  return {
    x: strength * Math.tanh((mid.x - innerWidth / 2) / innerWidth + 0.65 * Math.sin(yaw)),
    y: strength * Math.tanh((mid.y - innerHeight / 2) / innerHeight + (cam.pitch - 45) / 60),
  }
})
function shift(factor: number) {
  if (!bg.value?.parallax) return
  return { transform: `translate3d(${offset.value.x * factor}%, ${offset.value.y * factor}%, 0)` }
}
</script>

<template>
  <div v-if="bg && (bg.far || bg.near)" class="surround" aria-hidden="true">
    <img v-if="bg.far" alt="" :src="backdropUrl(bg.far)" :style="shift(.35)" />
    <img v-if="bg.near" alt="" :src="backdropUrl(bg.near)" :style="[shift(1), { opacity: bg.nearOpacity }]" />
    <div :style="{ opacity: bg.dim }" />
  </div>
</template>

<style scoped>
.surround, .surround div { position: absolute; inset: 0; background: #080e0e; pointer-events: none; }
.surround { overflow: hidden; }
img { position: absolute; top: -6%; left: -6%; width: 112%; height: 112%; object-fit: cover; }
@media (prefers-reduced-motion: reduce) {
  img { transform: none !important; }
}
</style>
