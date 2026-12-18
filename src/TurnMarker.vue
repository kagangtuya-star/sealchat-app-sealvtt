<script setup lang="ts">
import { computed } from 'vue'
import type { Grid, State } from './model'
import { pieceLayout, type Camera, type Overlay } from './render'

// JRPG-style cursor on the token whose turn it is. CSS animates it, so the canvas never redraws per frame.
const props = defineProps<{ state: State; cam: Camera; over: Overlay; grid: Grid }>()
const marker = computed(() => {
  const { state, cam, over, grid } = props
  const id = state.scene.battle.ids.length ? state.scene.battle.current : ''
  const t = id && state.scene.pieces.find(p => p.id === id)
  if (!t) return
  const pose = over.drag[t.id] || over.committing[t.id] || over.live.moving.find((m: any) => m.id === t.id)?.point || t
  const { radius } = pieceLayout({ ...t, size: pose.size ?? t.size }, grid, cam.z)
  const size = Math.max(84, 2 * radius + 48)
  return {
    style: {
      left: `${pose.x * cam.z + cam.x - size / 2}px`,
      top: `${pose.y * cam.z + cam.y - size / 2}px`,
      width: `${size}px`,
      height: `${size}px`,
    },
    // The HUD's caption sits where the arrow would bob.
    arrow: over.hud !== t.id,
  }
})
const chevrons = [45, 135, 225, 315]
</script>

<template>
  <div v-if="marker" class="turn" :style="marker.style" aria-hidden="true">
    <div class="glow" />
    <svg class="spin" viewBox="-50 -50 100 100">
      <circle r="46" class="track" vector-effect="non-scaling-stroke" />
      <circle r="46" class="dash" vector-effect="non-scaling-stroke" />
      <path v-for="a in chevrons" :key="a" :transform="`rotate(${a})`" d="M0 -36 L-8 -49 L0 -45.5 L8 -49 Z" class="chevron" />
    </svg>
    <svg class="spin reverse" viewBox="-50 -50 100 100">
      <circle r="39.5" class="inner" vector-effect="non-scaling-stroke" />
    </svg>
    <svg v-if="marker.arrow" class="arrow" viewBox="0 0 24 26">
      <path d="M12 24 L2 9 H8 V2 H16 V9 H22 Z" />
      <path d="M12 19 L6 11 H10 V5" class="shine" />
    </svg>
  </div>
</template>

<style scoped>
.turn {
  position: fixed;
  z-index: 0;
  pointer-events: none;
  --gold: #ffd166;
}
.turn svg { position: absolute; overflow: visible; }
.spin { inset: 0; width: 100%; height: 100%; animation: spin 7s linear infinite; }
.spin.reverse { animation-duration: 11s; animation-direction: reverse; }
.track { fill: none; stroke: #2b1b00b0; stroke-width: 6.5px; }
.dash { fill: none; stroke: var(--gold); stroke-width: 3.5px; stroke-dasharray: 16 7; filter: drop-shadow(0 0 4px #ffb300); }
.inner { fill: none; stroke: #fff3c4; stroke-width: 1.6px; stroke-dasharray: 3 6; opacity: 0.85; }
.chevron { fill: var(--gold); stroke: #3a2400; stroke-width: 1; stroke-linejoin: round; filter: drop-shadow(0 0 2px #ffb300); }
.glow {
  position: absolute;
  inset: -6%;
  border-radius: 50%;
  background: radial-gradient(circle, transparent 44%, #ffd16666 58%, #ffb300aa 66%, #ffb30033 74%, transparent 80%);
  mix-blend-mode: screen;
  animation: pulse 1.6s ease-in-out infinite;
}
.arrow {
  left: 50%;
  bottom: calc(100% + 4px);
  width: 30px;
  height: 33px;
  margin-left: -15px;
  fill: var(--gold);
  stroke: #3a2400;
  stroke-width: 1.4;
  stroke-linejoin: round;
  filter: drop-shadow(0 0 6px #ffb300) drop-shadow(0 2px 2px #0009);
  animation: bob 0.9s ease-in-out infinite alternate;
}
.shine { fill: none; stroke: #fffbe8; stroke-width: 1.4; stroke-linecap: round; opacity: 0.85; }
@keyframes spin { to { transform: rotate(360deg); } }
@keyframes pulse {
  0%, 100% { transform: scale(0.94); opacity: 0.55; }
  50% { transform: scale(1.04); opacity: 1; }
}
@keyframes bob { from { transform: translateY(0); } to { transform: translateY(-10px); } }
@media (prefers-reduced-motion: reduce) {
  .spin, .glow, .arrow { animation: none; }
}
</style>
