<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, watch } from 'vue'
import type { connection } from './connection'
import { advance, enqueue, placeBubble, revise, type Queue } from './dialogue'
import { visibleAt, type Camera, type Pose } from './projection'
import { pieceLayout, type Overlay } from './render'

const props = defineProps<{
  api: ReturnType<typeof connection>; poses: Pose[]; cam: Camera; over: Overlay; width: number; height: number
}>()
const { api } = props
const client = api.dialogueClient.value
const queues = reactive(new Map<string, Queue>())
const seen = new Set<string>()
const sizes = reactive(new Map<string, { w: number; h: number }>())
const actors = computed(() => {
  const state = api.state.value
  const result = new Map<string, Pose>()
  if (!state) return result
  const live = props.over.live
  for (const p of props.poses) {
    const id = p.t.identityId
    if (!id) continue
    if ((!state.gm || state.preview) && (p.t.hidden ||
      !visibleAt(state.board, live.mask || state.mask, live.mask ? live.edges : state.edges, p.t))) continue
    result.set(id, p)
  }
  return result
})
let timer = 0
function schedule() {
  clearTimeout(timer)
  const now = Date.now()
  let next = Infinity
  for (const [id, q] of queues) {
    advance(q, now)
    if (!q.length) queues.delete(id)
    else next = Math.min(next, q[0].until)
  }
  if (Number.isFinite(next)) timer = window.setTimeout(schedule, next - now)
}
function remove({ messageId }: { messageId: string }) {
  for (const q of queues.values()) revise(q, messageId, '', Date.now())
  schedule()
}
function receive(m: { messageId: string; actor: { identityId: string }; contentText: string; icMode: string
  isWhisper: boolean; isArchived: boolean; isDeleted: boolean }, edit = false) {
  const id = m.actor?.identityId
  const text = m.contentText?.trim()
  if (!m.messageId || !actors.value.has(id) || !text || m.icMode !== 'ic' || m.isWhisper || m.isArchived || m.isDeleted) {
    if (edit) remove(m)
    return
  }
  const body = Array.from(text).slice(0, 360).join('')
  if (edit) {
    const q = queues.get(id)
    if (q) revise(q, m.messageId, body, Date.now())
  } else {
    if (seen.has(m.messageId)) return
    seen.add(m.messageId)
    if (seen.size > 512) seen.delete(seen.values().next().value!)
    if (!queues.has(id)) queues.set(id, [])
    enqueue(queues.get(id)!, { id: m.messageId, text: body, at: Date.now() })
  }
  schedule()
}
if (client?.capabilities.includes('theater.dialogue.subscribe') && client.theater?.dialogue?.subscribeMany) {
  const dialogue = client.theater.dialogue
  const off = [dialogue.onCreated(m => receive(m)), dialogue.onUpdated(m => receive(m, true)), dialogue.onRemoved(remove)]
  watch(actors, (current, previous) => {
    let changed = current.size !== (previous?.size ?? 0)
    for (const [id, pose] of previous || []) {
      if (current.get(id)?.t.id !== pose.t.id) {
        queues.delete(id)
        changed = true
      }
    }
    if (changed) api.subscribeRoles([...current.keys()])
  }, { immediate: true })
  onBeforeUnmount(() => {
    off.forEach(fn => fn())
    api.subscribeRoles([])
    clearTimeout(timer)
  })
}

// Measure wrapped text only when its box changes, never on camera frames.
const observer = new ResizeObserver(entries => {
  for (const { target } of entries) {
    const el = target as HTMLElement
    if (el.isConnected) sizes.set(el.dataset.actor!, { w: el.offsetWidth, h: el.offsetHeight })
  }
})
const vMeasure = {
  mounted(el: HTMLElement) { observer.observe(el) },
  unmounted(el: HTMLElement) { observer.unobserve(el); sizes.delete(el.dataset.actor!) },
}
// Set once per mounted line: changing animation-delay while panning would shorten it.
const vExpires = {
  mounted(el: HTMLElement, { value }: { value: number }) {
    el.style.setProperty('--delay', `${Math.max(0, value - Date.now() - 240)}ms`)
  },
}
onBeforeUnmount(() => observer.disconnect())
const bubbles = computed(() => {
  const occupied: { x: number; y: number; w: number; h: number }[] = []
  const scene = api.state.value?.scene
  if (!scene || !queues.size) return []
  const tokens = props.poses.map(({ center, radius, height }) => ({
    x: center.x - radius, y: center.y - height, w: radius * 2, h: height * 2,
  }))
  return [...queues].filter(([, q]) => q.length).sort((a, b) => b[1][0].lines[0].at - a[1][0].lines[0].at)
    .flatMap(([id, q]) => {
      const p = actors.value.get(id)
      if (!p) return []
      const { t, center, body, lean, radius, height } = p
      if (center.x < 0 || center.x > props.width || center.y < 0 || center.y > props.height) return []
      const active = scene.battle.current === t.id
      const layout = pieceLayout(t, scene.grid, props.cam.z, active, p)
      const extent = lean ? Math.abs(lean.b) * radius + Math.abs(lean.d) * height : height
      let top = center.y - extent
      if (t.mark || t.locked || t.hidden || t.elevation) top = Math.min(top, body.y + layout.markY - 12)
      if (active) top = Math.min(top, body.y - height - 48)
      const bottom = Math.max(center.y + extent, body.y + layout.labelY + 12)
      const size = sizes.get(id)
      const pos = size && placeBubble(center.x, top, bottom, size.w, size.h, props.width, props.height, occupied, tokens)
      const style = pos ? { left: `${pos.x}px`, top: `${pos.y}px`, '--tip': `${pos.tip}px`, '--tail': `${pos.tail}px` } : { visibility: 'hidden' as const }
      return [{ id, style, below: pos?.below, text: q[0].lines.map(l => l.text).join('\n'), until: q[0].until }]
    })
})
</script>

<template>
  <div class="dialogue" :style="{ width: `${width}px` }" aria-hidden="true">
    <div v-for="b in bubbles" :key="b.id" v-measure :data-actor="b.id" class="bubble" :class="{ below: b.below }" :style="b.style">
      <div :key="b.until" v-expires="b.until" class="paper">
        <span dir="auto">{{ b.text }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.dialogue { position: absolute; inset: 0; pointer-events: none; overflow: hidden; }
.bubble { position: absolute; width: max-content; max-width: min(280px, 100% - 16px); }
.paper {
  position: relative; padding: 8px 13px; min-width: 44px; color: #22252b; background: #fffefa;
  border-radius: 8px; font: 500 15px/1.5 system-ui, sans-serif;
  filter: drop-shadow(0 1px 1px #101411bb) drop-shadow(0 3px 7px #10141155);
  animation: enter 150ms ease-out, leave 240ms var(--delay) forwards;
}
span { white-space: pre-wrap; overflow-wrap: anywhere; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 5; overflow: hidden; }
.paper::after {
  content: ''; position: absolute; top: calc(100% - 1px); left: -30px; right: -30px; height: var(--tail);
  background: inherit; --base: clamp(45px, var(--tip) + 30px, 100% - 45px);
  clip-path: polygon(calc(var(--base) - 8px) 0, calc(var(--base) + 8px) 0, calc(var(--tip) + 30px) 100%);
}
.below .paper::after { top: auto; bottom: calc(100% - 1px); transform: scaleY(-1); }
@keyframes enter { from { opacity: 0; transform: translateY(5px); } }
@keyframes leave { to { opacity: 0; } }
@media (max-width: 640px) { .paper { font-size: 14px; } }
@media (prefers-reduced-motion: reduce) { .paper { animation: none; } }
</style>
