<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ancestors, resolvePreset, type Point, type State } from './model'
import { pieceAnchor, pieceTransform, projection, visibleAt } from './projection'
import { groundHeight } from './terrain'
import { snap, type Camera } from './render'
import { arrange, type Deployment, type Formation, type Numbering, type Placement } from './deployment'
import { url } from './assets'
import Icon from './Icon.vue'

const props = defineProps<{
  request: Deployment; state: State; cam: Camera; initial: Formation; numbering: Numbering
  world: (p: Point) => Point; zoom: (factor: number, p: Point) => void
  spawn: (items: Placement[], numbering: Numbering) => Promise<boolean>
}>()
const emit = defineEmits<{ cancel: []; placed: [mode: Formation] }>()
const modes = [
  ['stack', '重合', 'layers'], ['random', '随机', 'shuffle'],
  ['matrix', '矩阵', 'grid-2x2'], ['line', '横线', 'move-horizontal'],
] as const
const mode = ref(props.initial)
const seed = ref(Math.floor(Math.random() * 0x100000000))
const gap = ref(0), columns = ref<number>(), radius = ref<number>(), angle = ref(0)
const moving = ref(false), busy = ref(false), free = ref(false)
const moved = ref<Point>()
const anchor = computed(() => moved.value || props.request.anchor)
const grid = computed(() => props.state.scene.grid)
const tree = computed(() => props.state.catalog.tokenFolders || [])
const folder = computed(() => tree.value.find(f => f.id === props.request.folderId))
const children = computed(() => !!folder.value && tree.value.some(f => f.parentId === folder.value!.id))
const recursive = ref(!!props.request.folderId &&
  !props.state.catalog.assets.some(a => a.folderId === props.request.folderId))
const entries = computed(() => {
  const { assets } = props.state.catalog
  const { folderId, ids } = props.request
  const list = folderId ? assets.filter(a => a.folderId === folderId ||
    (recursive.value && ancestors(tree.value, a.folderId).some(f => f.id === folderId))) :
    ids.map(id => assets.find(a => a.id === id)).filter(a => !!a)
  return list.map(a => ({ asset: a!, ...resolvePreset(tree.value, a!.folderId, a!.preset) }))
})
const count = computed(() => entries.value.length)
const cols = computed(() => columns.value || Math.ceil(Math.sqrt(count.value)))
const autoRadius = computed(() => Math.ceil(Math.sqrt(entries.value.reduce((sum, t) => sum + (t.size + gap.value) ** 2, 0))))
const preview = computed(() => {
  const { board, mask, gm } = props.state
  const n = count.value
  if (!n || n > 24 || (!props.request.folderId && n !== props.request.ids.length))
    return { items: [], error: n > 24 ? `共 ${n} 枚，一次最多放置 24 枚` : n ? '所选素材已变更' : '没有可放置的棋子' }
  const g = free.value || props.request.free ? { ...grid.value, snap: false } : grid.value
  const { points, error } = arrange(entries.value.map(t => t.size), anchor.value, g, board, {
    mode: mode.value, gap: Number(gap.value) || 0, columns: cols.value, angle: Number(angle.value) || 0,
    radius: radius.value || autoRadius.value, seed: seed.value,
  }, snap)
  const items = points.map((p, i) => {
    const t = entries.value[i]
    const blocked = !gm && !visibleAt(board, mask, props.state.edges, p)
    const art = view.value.rise && t.standee
    return { ...p, asset: t.asset.id, blocked, art, src: art && art !== 'token' ? art : url(t.asset),
      rotation: t.rotation, tilt: t.tilt || 0, size: t.size * g.size, elevation: (t.elevation || 0) * g.size }
  })
  return { items, error: error || (items.some(t => t.blocked) ? '请将编队移到可见区域' : '') }
})
const view = computed(() => projection(props.cam))
const cssPoint = (p: Point) => ({ left: `${p.x}px`, top: `${p.y}px` })
function ghost(t: typeof preview.value.items[number]) {
  const r = t.size * props.cam.z * 0.46
  const { body, height, lift } = pieceAnchor(t, r, !!t.art, view.value, t.elevation * props.cam.z,
    groundHeight(props.state.scene.terrain, t))
  const m = pieceTransform(t.tilt, (props.cam.yaw + t.rotation) * Math.PI / 180, view.value)
  const transform = m ? `matrix(${m.a},${m.b},${m.c},${m.d},${-m.c * lift},${(1 - m.d) * lift})` :
    `rotate(${view.value.rise ? 0 : t.rotation}deg)`
  return { ...cssPoint(body), width: `${2 * r}px`, height: `${2 * height}px`,
    transform: `translate(-50%, -50%) ${transform}` }
}
const center = computed(() => {
  const items = preview.value.items
  if (!items.length) return anchor.value
  const midpoint = (axis: keyof Point) => (Math.min(...items.map(p => p[axis] - p.size / 2)) +
    Math.max(...items.map(p => p[axis] + p.size / 2))) / 2
  return { x: midpoint('x'), y: midpoint('y') }
})
const projectedCenter = computed(() => view.value.project(center.value, groundHeight(props.state.scene.terrain, center.value)))
const right = ref(false), top = ref(false)
function positionPanel() {
  const p = projectedCenter.value
  right.value = p.x < innerWidth / 2
  top.value = p.y > innerHeight * .57
}
watch(() => props.request.hover, hover => {
  if (!hover) positionPanel()
}, { immediate: true })
const form = ref<HTMLFormElement>()
function move(e: PointerEvent) {
  if (!moving.value || busy.value) return
  moved.value = props.world({ x: e.clientX, y: e.clientY })
}
function start(e: PointerEvent) {
  if (e.button !== 0 || busy.value) return
  const surface = e.currentTarget as HTMLElement
  surface.setPointerCapture(e.pointerId)
  moving.value = true
  move(e)
}
async function confirm() {
  if (busy.value || preview.value.error || props.request.hover) return
  busy.value = true
  const items = preview.value.items.map(({ asset, x, y }) => ({ asset, x, y }))
  if (await props.spawn(items, props.numbering)) emit('placed', mode.value)
  busy.value = false
}
function key(e: KeyboardEvent) {
  if (props.request.hover) return
  e.stopImmediatePropagation()
  if (busy.value) return
  if (e.key === 'Escape') return emit('cancel')
  if (e.key === 'Control' || e.key === 'Meta') free.value = true
  if (e.target instanceof HTMLInputElement) return
  if (e.key === 'Enter') {
    e.preventDefault()
    form.value?.requestSubmit()
  } else if (/^[1-4]$/.test(e.key)) mode.value = modes[Number(e.key) - 1][0]
  else if (e.key.toLowerCase() === 'r' && mode.value === 'random') seed.value++
}
function release(e: KeyboardEvent) {
  if (!e.ctrlKey && !e.metaKey) free.value = false
}
onMounted(() => {
  window.addEventListener('keydown', key, true)
  window.addEventListener('keyup', release, true)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', key, true)
  window.removeEventListener('keyup', release, true)
})
</script>
<template>
  <div class="deployment" :class="{ hover: request.hover }">
    <div class="surface" @pointerdown="start" @pointermove="move" @lostpointercapture="moving = false; positionPanel()"
      @wheel.prevent="zoom(Math.exp(-$event.deltaY * .0015), { x: $event.clientX, y: $event.clientY })">
      <img v-for="(t,i) in preview.items" :key="i" class="ghost" draggable="false" alt=""
        :class="{ art: t.art, invalid: t.blocked || (preview.error && !preview.items.some(p => p.blocked)) }"
        :style="ghost(t)"
        :src="t.src" />
      <div v-if="preview.items.length" class="anchor" :style="cssPoint(projectedCenter)">
        <strong v-if="mode === 'stack'">{{ count }}</strong>
        <Icon v-else name="crosshair" :size="18" />
      </div>
    </div>
    <form v-if="!request.hover" ref="form" class="float deploy-panel" :class="{ rightSide: right, topSide: top }"
      aria-label="批量放置" @submit.prevent="confirm">
      <fieldset :disabled="busy">
        <header class="row"><strong class="grow">{{ folder?.name || '批量放置' }}</strong><small>{{ count }} 枚</small>
          <button type="button" title="取消放置" @click="emit('cancel')"><Icon name="x" /></button>
        </header>
        <div class="modes">
          <button v-for="[id, text, icon] in modes" :key="id" type="button" :aria-pressed="mode === id"
            :class="{ active: mode === id }" @click="mode = id"><Icon :name="icon" :size="16" />{{ text }}</button>
        </div>
        <label v-if="children">包含子文件夹<input type="checkbox" v-model="recursive" /></label>
        <label v-if="mode === 'matrix'">列数<input type="number" required min="1" :max="Math.max(1,count)" :value="cols"
          @input="columns = Number(($event.target as HTMLInputElement).value)" /></label>
        <label v-if="mode === 'random'">半径（格）
          <button type="button" title="重新随机" @click="seed++"><Icon name="shuffle" :size="16" /></button>
          <input type="number" required min="0.25" step="any" :value="radius || autoRadius"
            @input="radius = Number(($event.target as HTMLInputElement).value)" /></label>
        <label v-if="mode === 'line'">方向（°）<input type="number" v-model.number="angle" min="-360" max="360" step="any" required /></label>
        <label v-if="mode !== 'stack'">间距（格）<input type="number" v-model.number="gap" min="0" max="100" step="any" required /></label>
        <div v-if="preview.error" class="danger" role="alert">{{ preview.error }}</div>
        <footer class="row">
          <button type="button" @click="emit('cancel')">取消</button>
          <button class="primary" :disabled="!!preview.error"><Icon name="check" />放置 {{ count }} 枚</button>
        </footer>
      </fieldset>
    </form>
  </div>
</template>
<style scoped>
.deployment, .surface { position: fixed; inset: 0; overflow: hidden; }
.deployment { z-index: 12; }
.deployment.hover { pointer-events: none; z-index: 1; }
.surface { cursor: crosshair; touch-action: none; }
.ghost, .anchor { position: absolute; pointer-events: none; }
.ghost { aspect-ratio: 1; object-fit: contain; border-radius: 50%; opacity: .72; outline: 2px solid var(--mint); }
.ghost.invalid { outline: 2px dashed #ff8076; }
.ghost.art { object-position: bottom; border-radius: 3px; }
.anchor { transform: translate(-50%, -50%); display: grid; place-items: center; min-width: 24px; height: 24px;
  color: var(--mint); background: #101615dc; border-radius: 50%; }
.deploy-panel { left: 12px; top: 50%; transform: translateY(-50%); width: min(288px, 100vw - 24px);
  max-height: calc(100dvh - 24px); overflow: auto; padding: 10px; }
.rightSide { left: auto; right: 12px; }
fieldset { margin: 0; padding: 0; border: none; min-width: 0; display: grid; gap: 7px; }
.modes { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); background: #101615; border-radius: 5px; }
.modes button { flex-direction: column; gap: 3px; }
footer { padding-top: 7px; border-top: 1px solid var(--line); }
@media (max-width: 660px) {
  .deploy-panel { left: 50%; top: auto; bottom: 6px; transform: translateX(-50%); width: min(360px, 100vw - 12px); max-height: 48dvh; }
  .deploy-panel.topSide { bottom: auto; top: 6px; }
  .modes button { flex-direction: row; }
}
</style>
