<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, computed, reactive, watch } from 'vue'
import { connection } from './connection'
import { interaction, tools, choices } from './interaction'
import { url } from './assets'
import { snap } from './render'
import DeploymentPreview from './DeploymentPreview.vue'
import type { Deployment, Formation, Numbering } from './deployment'
import { getDurationHMS, getHMSDuration } from './legacy/helpers/timer'
import Icon from './Icon.vue'
import Library from './Library.vue'
import TokenTemplate from './TokenTemplate.vue'
import Initiative from './Initiative.vue'
import ToolStrip from './ToolStrip.vue'
import WallTransfer from './WallTransfer.vue'
import WallRepair from './WallRepair.vue'
import StripRange from './StripRange.vue'
import StrokeOptions from './StrokeOptions.vue'
import MapText from './MapText.vue'
import { fontSize } from './markGeometry'
import { solidNames, spatialDistance } from './spatial'
import { absoluteRoute } from './terrain'
import QuickEdit from './QuickEdit.vue'
import TokenHud from './TokenHud.vue'
import TurnMarker from './TurnMarker.vue'
import TokenBubbles from './TokenBubbles.vue'
import CharacterField from './CharacterField.vue'
import ViewControl from './ViewControl.vue'
import BoardBackdrop from './BoardBackdrop.vue'
import PostureControl from './PostureControl.vue'
import PostureHandles from './PostureHandles.vue'
import { maxTokenTilt, type Backdrop } from './model'
import StandeeField from './StandeeField.vue'
import WeatherStrip from './WeatherStrip.vue'
import TerrainStrip from './TerrainStrip.vue'
import Notebook from './Notebook.vue'
import { defaultChaseSpeed, defaultMoveSpeed, maxChaseSpeed, distance, weatherPresetGroups, weatherPresets, weatherSeed, type Mark } from './model'
import { weatherEngine, type WeatherPrefs } from './weather'
import { tooltips } from './tooltip'
const api = connection()
const { state, message, syncError, connected, members, update, tell } = api
const canvas = ref<HTMLCanvasElement>()
const weatherCanvas = ref<HTMLCanvasElement>()
const backdropPreview = ref<Backdrop>()
const {
  gm,
  brush, terrain, terrainStyle, terrainPreview, terrainBusy, autoTerrain, resetTerrain,
  cam,
  view,
  displayed,
  activePose,
  postureTools, posturePieces, postureDrag, axis, pickAxis, adjustPosture, finishPosture, wheel,
  setView,
  flatTool,
  overlaps,
  cyclePiece,
  chaseSpeed,
  over,
  ruler,
  undoMeasure,
  tool,
  mode,
  panel,
  menu,
  draft,
  finishText,
  changeStyle,
  ink,
  wallDash,
  setWallDash,
  selected,
  layerSelection,
  linkEnds,
  batchMarks,
  additive,
  boxMode,
  grid,
  openForm,
  editCaption,
  finishCaption,
  choose,
  resetWeather,
  saveWeather,
  weatherDirty,
  spawn,
  batch,
  inspect,
  apply,
  finish,
  down,
  move,
  up,
  dbl,
  selectedMark,
  deleteMark,
  zoom,
  fit,
  closeUp,
  focus,
  locate,
  signal,
  world,
  center,
  cancelPointer,
} = interaction(api, canvas)
const scene = computed(() => state.value!.scene)
watch([() => state.value?.board.id, gm, () => state.value?.canEdit], () => { backdropPreview.value = undefined })
const touchControls = computed(() => compact.value || navigator.maxTouchPoints > 0)
function common<T>(get: (m: Mark) => T) {
  const values = layerSelection.value.map(get)
  return values.every(v => v === values[0]) ? values[0] : undefined
}
const layerKind = computed(() => common(m => m.kind))
const layerDash = computed(() => common(m => m.dash))
const layerColor = computed(() => common(m => m.color))
const layerOpen = computed(() => common(m => m.open))
const radius = computed(() => common(m => +(distance(m.points[0], m.points[1]) / grid.value.size).toFixed(3)))
const proportional = ref(false)
watch(mode, () => { proportional.value = false })
function setRadius(e: Event) {
  const input = e.target as HTMLInputElement
  if (proportional.value) {
    if (input.value && input.validity.valid && input.valueAsNumber !== 100)
      void batchMarks({ scale: input.valueAsNumber / 100 })
    input.value = '100'
  } else if (input.value && input.validity.valid) void batchMarks({ radius: input.valueAsNumber * grid.value.size })
  else input.value = String(radius.value ?? '')
}
const sourceAsset = computed(() => state.value?.catalog.assets.find(a => a.id === draft.value?.asset))
const templateMode = ref<'' | 'update' | 'copy'>('')
const uploadingArt = ref(false)
watch(panel, () => { templateMode.value = ''; uploadingArt.value = false })
// Width the open notebook takes from the right edge; right-anchored panels move aside.
const notesOffset = ref(0)
const viewport = reactive({ width: innerWidth, height: innerHeight })
function resizeLayout() {
  viewport.width = innerWidth
  viewport.height = innerHeight
}
const available = computed(() => viewport.width - notesOffset.value)
const compact = computed(() => available.value <= 640 || viewport.height <= 475)
// Keep desktop choices when rotating the device or resizing the notebook.
const wideBars = reactive({ top: true, left: true, bottom: true })
const smallBars = reactive({ top: false, left: false, bottom: false })
const bars = computed(() => compact.value ? smallBars : wideBars)
function pickTool(id: string) {
  choose(tool.value === id ? 'select' : id)
  if (compact.value) bars.value.left = false
}
const currentTool = computed(() => tools.find(([id]) => id === tool.value) || tools[0])
const colors = ['#f8c763', '#ff8676', '#b79aff', '#83c8ff', '#67e3bb', '#ffffff', '#242927']
const visibleTools = computed(() => (gm.value ? tools : tools.slice(0, 6)))
const floating = computed(() => choices[tool.value] || tool.value === 'measure' || tool.value === 'weather' || selectedMark.value)
const style = computed(() => selectedMark.value || ink)
const shape = computed(() => selectedMark.value?.kind || mode.value)
const captionField = computed(() => selectedMark.value
  ? !!selectedMark.value.template : tool.value === 'cone' && mode.value !== 'moveMark')
const labelMode = computed(() => ['text', 'note'].includes(shape.value))
const filled = computed(() => selectedMark.value?.fill ?? (tool.value === 'cone' ? ink.templateFill : ink.fill))
const measured = computed(() => spatialDistance(absoluteRoute(state.value?.scene.terrain, over.measure, grid.value), grid.value))
const endpoints = ['start', 'end'] as const
const endpoint = (key: typeof endpoints[number]) => over.measure.at(key === 'start' ? 0 : -1)
function editHeight(e: Event, key: 'elevation' | 'thickness' | 'start' | 'end', old: number) {
  const input = e.target as HTMLInputElement
  const value = +input.valueAsNumber.toFixed(2)
  if (!input.value || !input.validity.valid || !Number.isFinite(value)) {
    input.value = String(old)
    return
  }
  input.value = String(value)
  if (key === 'start' || key === 'end') {
    const p = endpoint(key)
    if (p) p.elevation = value
    else ruler[key] = value
  } else if (value !== old) changeStyle({ [key]: value })
}
const confirm = ref('')
const wallTransfer = ref(false)
const repairScope = ref<string[]>([])
function startRepair() {
  repairScope.value = layerSelection.value.map(m => m.id)
  choose('wall', 'repair')
}
watch([tool, () => state.value?.board.id, gm], () => { wallTransfer.value = false })
watch([tool, () => state.value?.board.id, () => state.value?.preview], () => { confirm.value = '' })
const eyes = computed(() => scene.value.pieces.filter(p => !p.hidden && p.shareVision && p.sight > 0).length)
const lights = computed(() => scene.value.pieces.filter(p => !p.hidden && p.lit && (p.light || p.dim)).length
  + scene.value.marks.filter(m => m.kind === 'light' && !m.open).length)
const now = ref(Date.now()),
  minutes = ref(5)
const remaining = computed(() => {
  const duration = getDurationHMS(Math.max(0, (scene.value.timer || 0) - now.value))
  return [duration.hour, duration.minute, duration.second].map((n) => String(n).padStart(2, '0')).join(':')
})
const clock = window.setInterval(() => (now.value = Date.now()), 1000)
onBeforeUnmount(() => clearInterval(clock))
function open(name: string) {
  const close = panel.value === name
  choose('select')
  panel.value = close ? '' : name
}
function gather() {
  signal('focus', world(center()))
  tell('已召集频道成员')
}
const numbering = ref<Numbering>('off')
const formation = ref<Formation>('matrix')
const deployment = ref<Deployment>()
let dragging: Pick<Deployment, 'ids' | 'folderId'> | undefined
function endDrag() {
  dragging = undefined
  if (deployment.value?.hover) deployment.value = undefined
}
function startDrag(ids: string[], folderId?: string) {
  dragging = { ids, folderId }
}
function addToken(ids: string[], folderId?: string, anchor = world(center()), free = false) {
  const s = state.value
  if (!s?.canEdit || s.preview) return
  if (ids.length > 24) return tell('一次最多放置 24 枚，请减少选择')
  if (folderId || ids.length > 1) {
    deployment.value = { ids, folderId, anchor, free, hover: false }
  } else if (ids.length) {
    const pos = free ? anchor : snap(anchor, s.scene.grid)
    void spawn([{ asset: ids[0], x: Math.max(0, Math.min(pos.x, s.board.width)),
      y: Math.max(0, Math.min(pos.y, s.board.height)) }], numbering.value)
  }
  panel.value = ''
}
watch(() => [state.value?.board.id, state.value?.uid, state.value?.preview, state.value?.canEdit].join(':'),
  () => { endDrag(); deployment.value = undefined })
function join() {
  menu.value = undefined
  void update({ op: 'battle', action: 'join', ids: selected.value.map((t) => t.id) })
}
async function saveGrid() {
  if (await update({ op: 'grid', grid: over.grid })) choose('select')
}
function light(field: 'fogEnabled' | 'dynamic' | 'dark', value: boolean) {
  if (field === 'fogEnabled' && !value && confirm.value !== 'disable') {
    confirm.value = 'disable'
    return
  }
  confirm.value = ''
  void update({ op: 'lighting', [field]: value })
}
function togglePlayerDoors() {
  void update({ op: 'doorPolicy', allowPlayerDoors: !scene.value.allowPlayerDoors })
}
function danger(op: string) {
  if (confirm.value === op) {
    void update({ op })
    confirm.value = ''
  } else confirm.value = op
}
function dragOver(e: DragEvent) {
  if (!dragging || (!dragging.folderId && dragging.ids.length < 2)) return
  deployment.value = { ...dragging, anchor: world({ x: e.clientX, y: e.clientY }), free: e.ctrlKey || e.metaKey, hover: true }
}
function drop(e: DragEvent) {
  const data = dragging
  dragging = undefined
  if (data) addToken(data.ids, data.folderId, world({ x: e.clientX, y: e.clientY }), e.ctrlKey || e.metaKey)
  if (deployment.value?.hover) deployment.value = undefined
}
function options(sub: string) {
  choose(tool.value, sub)
  if (sub === 'paint') ink.width = 18
  else if (sub === 'brush') ink.width = 4
}
const savingSpeed = ref(false)
let speedRequest = 0
async function syncSpeed(speed?: number) {
  const request = ++speedRequest
  savingSpeed.value = true
  try {
    const result = await api.call({ op: 'chaseSpeed', speed })
    if (request === speedRequest) chaseSpeed.value = result.speed
  } catch (error) {
    if (request === speedRequest) tell(error)
  } finally {
    if (request === speedRequest) savingSpeed.value = false
  }
}
watch(() => connected.value && state.value?.canEdit && state.value.uid, uid => {
  speedRequest++
  chaseSpeed.value = defaultChaseSpeed
  if (uid) void syncSpeed()
})
// Personal display settings for weather; they never touch the shared scene.
const prefsKey = 'sealchat-vtt.weather'
function loadPrefs(): WeatherPrefs {
  const fallback: WeatherPrefs = { enabled: true, quality: 1, reduceFlash: false }
  try {
    const saved = JSON.parse(localStorage.getItem(prefsKey) || '{}')
    return {
      enabled: saved.enabled !== false,
      quality: [0, 1, 2].includes(saved.quality) ? saved.quality : 1,
      reduceFlash: saved.reduceFlash === true,
    }
  } catch {
    return fallback
  }
}
const prefs = reactive(loadPrefs())
watch(prefs, (v) => {
  try {
    localStorage.setItem(prefsKey, JSON.stringify(v))
  } catch {
    // Storage may be blocked inside the embed; the setting then lasts for this session only.
  }
})
const weatherOn = computed(() => !!state.value?.scene.weather?.on && !!state.value.scene.weather.layers.length)
let engine: ReturnType<typeof weatherEngine> | undefined
function weatherSource() {
  const s = state.value
  if (!s) return
  const weather = over.weather || s.scene.weather
  const omniscient = s.gm && !s.preview
  return {
    weather,
    cam,
    board: s.board,
    mask: !omniscient && weather?.hideUnexplored && s.mask ? over.live.mask || s.mask : undefined,
    prefs,
    // Precision tools keep their lines and labels readable through heavy weather.
    dim: ['measure', 'brush', 'cone', 'terrain'].includes(tool.value) ? 0.4 : 1,
  }
}
watch([() => state.value?.scene.weather, () => over.weather, () => state.value?.board.id, prefs], () => engine?.wake(),
  { deep: true })
let thunderAt = 0
function thunder() {
  const s = state.value
  if (!s || Date.now() - thunderAt < 1500) return
  thunderAt = Date.now()
  const seed = weatherSeed()
  engine?.thunder(seed)
  api.send({ op: 'signal', kind: 'thunder', x: s.board.width / 2, y: s.board.height / 2, seed })
}
// Signals stay in `live` for a moment; play each thunder once.
const heard = new Set<string>()
watch(api.live, (v) => {
  for (const s of v.signals)
    if (s.kind === 'thunder' && !heard.has(s.nonce)) {
      heard.add(s.nonce)
      if (heard.size > 32) heard.delete(heard.values().next().value!)
      engine?.thunder(s.seed)
    }
})
function preset(e: Event) {
  const el = e.target as HTMLSelectElement
  const p = weatherPresets[Number(el.value)]
  el.value = ''
  if (p && over.weather) {
    Object.assign(over.weather, JSON.parse(JSON.stringify({ layers: p.layers, wind: p.wind, tint: p.tint })), { on: true })
    tell(`已载入预设「${p.name}」，点击勾号应用`)
  }
}
// A new fog/cloud pattern is only sent with an explicit reshape, then kept until the next one.
let reseed = false
function reshape() {
  if (over.weather) over.weather.seed = weatherSeed()
  reseed = true
}
async function applyWeather() {
  const ok = await saveWeather(reseed)
  if (ok) reseed = false
}
watch(tool, () => (reseed = false))
let stopTips: (() => void) | undefined
onMounted(() => {
  window.addEventListener('resize', resizeLayout)
  engine = weatherEngine(weatherCanvas.value!, weatherSource)
  engine.wake()
  stopTips = tooltips(document.body)
})
onBeforeUnmount(() => {
  window.removeEventListener('resize', resizeLayout)
  engine?.destroy()
  stopTips?.()
})
onMounted(api.start)
onBeforeUnmount(api.stop)
</script>
<template>
  <main :style="{ '--notes': notesOffset + 'px' }"
    :class="{ compact, narrow: available <= 880, tiny: available <= 500, 'top-open': bars.top }" @contextmenu.prevent>
    <BoardBackdrop v-if="state && (view.backdrop || backdropPreview)" :cam="cam" :board="state.board"
      :backdrop="backdropPreview || scene.backdrop" />
    <canvas
      v-show="state"
      ref="canvas"
      aria-label="地图画布"
      :class="{ pan: tool === 'pan' || mode === 'repair', draw: tool !== 'select' && tool !== 'pan' && !['selectLayer', 'repair'].includes(mode), hover: over.hover }"
      @pointerdown="down"
      @pointermove="move"
      @pointerleave="over.terrainHover = undefined"
      @pointerup="up"
      @pointercancel="cancelPointer"
      @dblclick="dbl"
      @wheel.prevent="wheel"
      @dragover.prevent="dragOver"
      @dragleave="deployment?.hover && (deployment = undefined)"
      @drop.prevent="drop"
    />
    <canvas v-show="state" ref="weatherCanvas" class="weather" aria-hidden="true" />
    <div v-if="!state" class="status float">
      {{ syncError || message || '正在连接 SealChat…' }}
      <button v-if="syncError || message" @click="api.start">{{ syncError ? '重新加载' : '重连' }}</button>
    </div>
    <template v-else>
      <TurnMarker v-if="activePose" :pose="activePose" :cam="cam" :over="over" />
      <TokenBubbles v-if="view.bubbles && connected" :key="`${state.board.id}:${state.uid}:${gm}`"
        :api="api" :poses="displayed" :cam="cam" :over="over" :width="available" :height="viewport.height" />
      <ViewControl :key="`${state.board.id}:${state.uid}:${gm}`" :view="view" :flat="flatTool" :change="setView" :raised="bars.bottom"
        :quick="touchControls && !menu && !panel && !deployment && !over.editing && available >= 300"
        :picked="!!selected.length" @fit="fit" @focus="closeUp"
        :api="api" :gm="gm && state.canEdit" :saved="scene.backdrop" @preview="backdropPreview = $event" />
      <template v-if="postureTools && !(compact && menu) && !deployment">
        <PostureControl :selected="posturePieces" :grid="grid" :axis="axis" :raised="cam.pitch < 90"
          :small="viewport.height < 400 || available < 360" :narrow="available < 360"
          @pick="pickAxis" @adjust="adjustPosture" />
        <PostureHandles v-if="cam.pitch < 90 && selected.length === 1 && !menu"
          :pose="displayed.find(p => p.t.id === selected[0].id)!" :pitch="cam.pitch" :touch="touchControls"
          :width="available" :height="viewport.height" :dragging="postureDrag" :axis="axis"
          @adjust="adjustPosture" @finish="finishPosture" @wheel="wheel" />
      </template>
      <button v-if="cam.pitch < 90 && selected.length === 1 && overlaps.length > 1 && overlaps.includes(selected[0].id)"
        class="float stack-cycle" title="切换重叠棋子" aria-label="切换重叠棋子" @click="cyclePiece">
        <Icon name="layers" :size="16" />{{ overlaps.indexOf(selected[0].id) + 1 }}/{{ overlaps.length }}
      </button>
      <div class="float board row">
        <button class="fold" :aria-expanded="bars.top" :title="bars.top ? '收起顶部栏' : '展开顶部栏'"
          :aria-label="bars.top ? '收起顶部栏' : '展开顶部栏'" @click="bars.top = !bars.top">
          <Icon v-if="!bars.top" name="map" />
          <Icon :name="bars.top ? 'chevron-up' : 'chevron-down'" :size="15" />
        </button>
        <button v-if="bars.top" class="board-name" :disabled="!gm" @click="open('maps')" title="地图库">
          <Icon name="map" /><strong>{{ state.board.name }}</strong
          ><Icon v-if="gm" name="chevron-down" :size="14" />
        </button>
        <button v-if="bars.top && gm" class="grid-shortcut" title="地图设置 · 网格与移动速度" aria-label="地图设置" @click="choose('grid')">
          <Icon name="settings" :size="16" />
        </button>
      </div>
      <Initiative :key="state.board.id + state.preview" :state="state" @edit="update" @locate="locate" />
      <div v-if="bars.top || state.preview || !connected" class="float presence row">
        <button v-if="bars.top || !connected" title="在线成员" @click="open('members')" class="faces">
          <span v-for="m in members.slice(0, 3)" :key="m.userId" class="avatar" :title="m.displayName">
            <img v-if="m.avatar" :key="m.avatar" :src="m.avatar" alt="" hidden
              @load="($event.target as HTMLImageElement).hidden = false"
              @error="($event.target as HTMLImageElement).hidden = true" />
            <span>{{ Array.from(m.displayName?.trim() || m.userId || '?')[0] }}</span>
          </span>
          <span v-if="members.length > 3">+{{ members.length - 3 }}</span
          ><i :class="{ offline: !connected }" />
        </button>
        <button
          v-if="gm && bars.top"
          title="召集视角"
          @click="gather"
        >
          <Icon name="focus" />
        </button>
        <button
          v-if="state.gm && (bars.top || state.preview)"
          title="玩家视角"
          :class="{ active: state.preview }"
          @click="api.togglePreview"
        >
          <Icon :name="state.preview ? 'eye-off' : 'eye'" />{{ state.preview ? '退出预览' : '' }}
        </button>
      </div>
      <div v-if="panel === 'members'" class="float inspector members">
        <div class="row">
          <b>在线成员 · {{ members.length }}</b
          ><button title="关闭" @click="panel = ''"><Icon name="x" /></button>
        </div>
        <div v-for="m in members" :key="m.userId" class="row">
          {{ m.displayName }}<small v-if="m.userId === state.uid">我</small>
        </div>
        <label>彩色光标<input type="checkbox" v-model="over.cursors" /></label>
        <label v-if="state.canEdit">棋子追赶速度
          <select aria-label="棋子追赶速度" :value="chaseSpeed" :disabled="savingSpeed"
            @change="syncSpeed(Number(($event.target as HTMLSelectElement).value))">
            <option value="0">即时跟随</option>
            <option v-for="speed in maxChaseSpeed" :key="speed" :value="speed">{{ speed }} 格/秒</option>
          </select>
        </label>
        <label>天气显示<input type="checkbox" v-model="prefs.enabled" /></label>
        <template v-if="prefs.enabled">
          <label>天气画质<select v-model.number="prefs.quality" aria-label="天气画质">
            <option :value="0">低</option>
            <option :value="1">中</option>
            <option :value="2">高</option>
          </select></label>
          <label>减少闪烁<input type="checkbox" v-model="prefs.reduceFlash" /></label>
        </template>
        <template v-if="gm">
          <label>倒计时（分钟）<input type="number" v-model.number="minutes" min="1" max="1440" /></label>
          <button
            @click="
              update({
                op: 'timer',
                ms: scene.timer ? 0 : getHMSDuration({ hour: 0, minute: minutes, second: 0 }),
              })
            "
          >
            <Icon name="timer" />{{ scene.timer ? '清除计时' : '开始计时' }}
          </button>
        </template>
      </div>
      <button v-if="scene.timer" class="float clock" @click="open('members')">
        <Icon name="timer" />{{ remaining }}
      </button>
      <nav v-if="state.canEdit && !state.preview" class="float tools" aria-label="地图工具">
        <button class="fold" :aria-expanded="bars.left"
          :title="bars.left ? '收起工具栏' : `展开工具栏 · ${currentTool[2]}`"
          :aria-label="bars.left ? '收起工具栏' : `展开工具栏 · ${currentTool[2]}`"
          @click="bars.left = !bars.left">
          <Icon v-if="!bars.left" :name="currentTool[1]" />
          <Icon :name="bars.left ? 'chevron-left' : 'chevron-right'" :size="14" />
        </button>
        <template v-if="touchControls && (mode === 'select' || mode === 'selectLayer') && (!compact || !bars.left)">
          <button title="追加选择" aria-label="追加选择" :aria-pressed="additive" :class="{ active: additive }"
            @click="additive = !additive"><Icon name="lasso-select" /></button>
          <button title="框选" aria-label="框选" :aria-pressed="boxMode" :class="{ active: boxMode }"
            @click="boxMode = !boxMode"><Icon name="square-dashed" /></button>
        </template>
        <div v-if="bars.left" class="tool-list">
          <button
            v-for="[id, icon, label] in visibleTools"
            :key="id"
            :title="label"
            :aria-label="label"
            :class="{ active: tool === id, flagged: (id === 'weather' && weatherOn) ||
              (id === 'wall' && !!scene.allowPlayerDoors) ||
              (scene.fogEnabled !== false && (id === 'fog' || (id === 'light' && scene.dynamic))) }"
            :aria-pressed="tool === id"
            @click="pickTool(id)"
          >
            <Icon :name="icon" :size="20" />
          </button>
        </div>
      </nav>
      <MapText v-if="over.editing" :mark="over.editing" :cam="cam" :terrain="scene.terrain"
        @text="over.editing.text = $event" @finish="finishText" />
      <ToolStrip v-if="floating && !state.preview" :tool="tool" :mode="mode" :layer-selected="!!layerSelection.length"
        :selected="!!selectedMark" :combat="!!scene.battle.ids.length" :compact="compact" @choose="options"
        @close="choose('select')" @remove="deleteMark" @finish="finish">
        <template #selection>
          <div v-if="tool === 'measure' && over.spatial" class="layer-selection spatial-options">
            <label v-for="key in endpoints" :key="key">{{ key === 'start' ? '起高' : '终高' }}
              <input type="number" min="-100" max="100" step="any" :aria-label="key === 'start' ? '起点高度（格）' : '终点高度（格）'"
                :value="endpoint(key)?.elevation ?? ruler[key]" @keydown.enter="($event.target as HTMLInputElement).blur()"
                @change="editHeight($event, key, endpoint(key)?.elevation ?? ruler[key])" />
            </label>格
            <output v-if="over.measure.length">水平 {{ measured.horizontal }} · 高差 {{ measured.delta > 0 ? '+' : '' }}{{ measured.delta }} · 斜距 {{ measured.total }} {{ grid.unit }}</output>
          </div>
          <div v-if="captionField && cam.pitch < 90" class="layer-selection spatial-options">
            <div class="space-switch">
              <button :aria-pressed="style.volume === false" @click="changeStyle({ volume: false })">平面</button>
              <button :aria-pressed="style.volume !== false" @click="changeStyle({ volume: true })">{{ solidNames[shape] }}</button>
            </div>
            <template v-if="style.volume !== false">
              <label>{{ ['circle', 'cone'].includes(shape) ? '中心高' : '底高' }}
                <input type="number" min="-100" max="100" step="any" aria-label="模板离地高度（格）" :value="style.elevation ?? 0"
                  @keydown.enter="($event.target as HTMLInputElement).blur()" @change="editHeight($event, 'elevation', style.elevation ?? 0)" />
              </label>
              <label v-if="['beam','ring','rect'].includes(shape)">柱高
                <input type="number" min=".01" max="100" step="any" aria-label="柱高（格）" :value="style.thickness ?? 1"
                  @keydown.enter="($event.target as HTMLInputElement).blur()" @change="editHeight($event, 'thickness', style.thickness ?? 1)" />
              </label>格
            </template>
          </div>
          <div v-if="layerSelection.length" class="layer-selection">
            <span>已选 {{ layerSelection.length }}</span>
            <select v-if="tool === 'wall'" aria-label="墙体类型" :value="layerKind ?? ''"
              @change="batchMarks({ kind: ($event.target as HTMLSelectElement).value })">
              <option disabled value="">混合类型</option>
              <option value="wall">墙体</option>
              <option value="door">门</option>
              <option value="window">窗</option>
            </select>
            <div v-if="tool === 'wall' && gm" class="settings-group stroke-options">
              <StrokeOptions :dash="layerDash" @change="batchMarks({ dash: $event })" />
            </div>
            <button v-if="tool === 'wall' && layerSelection.length === 1" title="联动共用端点（Alt 临时分离）"
              aria-label="联动共用端点" :aria-pressed="linkEnds" :class="{ active: linkEnds }"
              @click="linkEnds = !linkEnds"><Icon name="link" :size="16" /></button>
            <template v-if="tool === 'light'">
              <label class="picker" :style="{ background: layerColor }" :title="layerColor || '混合颜色'">
                <Icon v-if="!layerColor" name="pipette" :size="16" />
                <input type="color" aria-label="光源颜色" :value="layerColor || '#ffffff'"
                  @change="batchMarks({ color: ($event.target as HTMLInputElement).value })" />
              </label>
              <div class="radius-control">
                <input :aria-label="proportional ? '光源半径缩放（%）' : '光源半径（格）'" type="number"
                  step="any" :min="proportional ? 1 : 0.01" max="10000" :value="proportional ? 100 : radius ?? ''"
                  placeholder="—" @focus="($event.target as HTMLInputElement).select()"
                  @keydown.enter="($event.target as HTMLInputElement).blur()" @change="setRadius" />
                <select v-model="proportional" aria-label="光源半径模式">
                  <option :value="false">半径（格）</option>
                  <option :value="true">缩放（%）</option>
                </select>
              </div>
            </template>
            <button v-for="open in [tool === 'wall', tool !== 'wall']" :key="String(open)"
              :class="{ active: layerOpen === open }" :aria-pressed="layerOpen === open"
              @click="layerOpen !== open && batchMarks({ open })">{{ tool === 'light' ? (open ? '熄灭' : '点亮') : (open ? '开启' : '关闭') }}</button>
            <button class="danger" title="删除所选对象" aria-label="删除所选对象"
              @click="batchMarks({ remove: true })"><Icon name="trash-2" :size="16" /></button>
          </div>
        </template>
        <template #actions>
          <button v-if="tool === 'cone' && mode !== 'moveMark'" title="模板吸附网格（按住 Ctrl / Cmd 临时取消）"
            aria-label="模板吸附网格" :aria-pressed="ink.templateSnap" :class="{ active: ink.templateSnap }"
            @click="ink.templateSnap = !ink.templateSnap"><Icon name="magnet" /></button>
          <input v-if="captionField && !over.editing" :key="selectedMark?.id || 'next'" class="template-label"
            maxlength="32" :placeholder="selectedMark ? '模板标签' : '标签（绘制前填写）'"
            :title="selectedMark ? '所选模板的标签，回车保存' : '下一个范围模板的标签'" aria-label="模板标签"
            :value="selectedMark ? selectedMark.text : ink.caption"
            @input="editCaption(($event.target as HTMLInputElement).value)"
            @keydown.enter="($event.target as HTMLInputElement).blur()" @change="finishCaption()" />
          <template v-if="tool === 'measure'">
            <div class="space-switch">
              <button :aria-pressed="!over.spatial" title="按地图测距规则" @click="over.spatial = false">平面</button>
              <button :aria-pressed="over.spatial" title="按实际水平距离与高差计算斜距" @click="over.spatial = true">空间</button>
            </div>
            <button v-if="over.spatial" title="吸附棋子高度（Ctrl / Cmd 临时取消）" aria-label="吸附棋子高度"
              :aria-pressed="ruler.snap" :class="{ active: ruler.snap }" @click="ruler.snap = !ruler.snap"><Icon name="magnet" /></button>
            <button title="连续测距（Shift 追加）" aria-label="连续测距" :aria-pressed="ruler.append"
              :class="{ active: ruler.append }" @click="ruler.append = !ruler.append"><Icon name="link" /></button>
            <button title="撤回一段" aria-label="撤回一段" :disabled="!over.measure.length" @click="undoMeasure"><Icon name="undo-2" /></button>
            <button title="清除路径" aria-label="清除路径" @click="over.measure = []"><Icon name="eraser" /></button>
          </template>
          <template v-if="selectedMark && !over.editing">
            <button v-if="labelMode" title="编辑文本" aria-label="编辑文本"
              @click="over.editing = { ...selectedMark }"><Icon name="square-pen" /></button>
            <button class="angle" title="重置旋转" aria-label="重置旋转" @click="changeStyle({ rotation: 0 })">
              <Icon name="rotate-ccw" :size="15" />{{ Math.round(selectedMark.rotation || 0) % 360 }}°
            </button>
          </template>
          <button
            v-if="tool === 'wall' && gm"
            :class="{ active: !!scene.allowPlayerDoors }"
            :aria-pressed="!!scene.allowPlayerDoors"
            :title="scene.allowPlayerDoors ? '允许非GM开关门：已开启（点击关闭）' : '允许非GM开关门：已关闭（点击开启）'"
            :aria-label="scene.allowPlayerDoors ? '禁止非GM开关门' : '允许非GM开关门'"
            @click="togglePlayerDoors"
          >
            <Icon :name="scene.allowPlayerDoors ? 'lock-open' : 'lock'" :size="16" />
          </button>
          <template v-if="tool === 'weather' && over.weather">
            <select class="weather-preset" title="天气预设" aria-label="天气预设" @change="preset">
              <option value="">预设…</option>
              <optgroup v-for="group in weatherPresetGroups" :key="group" :label="group">
                <template v-for="(p, i) in weatherPresets" :key="p.name">
                  <option v-if="p.group === group" :value="i">{{ p.name }}</option>
                </template>
              </optgroup>
            </select>
            <button title="打雷（全频道同步）" aria-label="打雷" @click="thunder"><Icon name="zap" /></button>
            <button :title="over.weather.on ? '暂停天气' : '启用天气'" :aria-label="over.weather.on ? '暂停天气' : '启用天气'"
              :aria-pressed="over.weather.on" :class="{ active: over.weather.on }" @click="over.weather.on = !over.weather.on">
              <Icon name="power" />
            </button>
            <button title="重新生成雾与云影形状" aria-label="重新生成雾与云影形状" @click="reshape"><Icon name="shuffle" /></button>
            <button title="还原为已应用的天气" aria-label="还原为已应用的天气" :disabled="!weatherDirty()" @click="resetWeather">
              <Icon name="rotate-ccw" />
            </button>
            <button class="primary" title="应用到本频道" aria-label="应用到本频道" @click="applyWeather"><Icon name="check" /></button>
          </template>
          <template v-if="tool === 'grid'">
            <button v-if="state.libraryManager" title="将已保存网格设为默认" aria-label="将已保存网格设为默认"
              @click="update({ op: 'template', id: state.board.id }).then((r) => r && tell('已更新地图默认网格'))">
              <Icon name="save" />
            </button>
            <button class="primary" title="保存地图设置" aria-label="保存地图设置" @click="saveGrid"><Icon name="check" /></button>
          </template>
        </template>
        <WeatherStrip v-if="tool === 'weather' && over.weather" :key="state.board.id" :weather="over.weather" />
        <TerrainStrip v-if="tool === 'terrain' && gm" :terrain="terrain" :brush="brush" :mode="mode"
          :preview="terrainPreview" :busy="terrainBusy" :undo="state.undo" :redo="state.redo"
          @material="terrainStyle" @auto="autoTerrain" @cancel="resetTerrain" @history="update({ op: $event })" />
        <template v-if="tool === 'grid' && over.grid">
          <div class="settings-group grid-fields">
            <select title="网格" aria-label="网格" v-model="over.grid.type">
              <option value="square">方格</option>
              <option value="hexVertical">纵六角</option>
              <option value="hexHorizontal">横六角</option>
              <option value="none">无网格</option>
            </select>
            <label title="格宽 px"><Icon name="grid-2x2" :size="15" />
              <input aria-label="格宽 px" type="number" v-model.number="over.grid.size" min="8" max="1024" step="0.1" /></label>
            <label title="水平偏移"><Icon name="move-horizontal" :size="15" />
              <input aria-label="水平偏移" type="number" v-model.number="over.grid.x" /></label>
            <label title="垂直偏移"><Icon name="move-vertical" :size="15" />
              <input aria-label="垂直偏移" type="number" v-model.number="over.grid.y" /></label>
            <button title="吸附" aria-label="吸附" :aria-pressed="over.grid.snap" :class="{ active: over.grid.snap }"
              @click="over.grid.snap = !over.grid.snap"><Icon name="magnet" /></button>
            <input title="线色" aria-label="线色" type="color" v-model="over.grid.color" />
          </div>
          <div class="settings-group grid-fields">
            <label title="每格距离"><Icon name="ruler" :size="15" />
              <input aria-label="每格距离" type="number" min=".01" v-model.number="over.grid.distance" /></label>
            <input title="单位" aria-label="单位" v-model="over.grid.unit" maxlength="12" />
            <select title="测距" aria-label="测距" v-model="over.grid.metric">
              <option value="chebyshev">对角一格</option>
              <option value="alternating">交替对角线</option>
              <option value="manhattan">逐格</option>
              <option value="euclidean">直线</option>
            </select>
            <StripRange label="网格不透明度" icon="contrast" :min="0" :max="100" percent
              :value="over.grid.opacity * 100" @change="over.grid.opacity = $event / 100" />
          </div>
          <label class="settings-group grid-fields">远端棋子动画速度
            <input type="range" min="1" max="20" step="1" aria-label="远端棋子动画速度"
              :value="over.grid.moveSpeed ?? defaultMoveSpeed"
              @input="over.grid.moveSpeed = Number(($event.target as HTMLInputElement).value)" />
            <output>{{ over.grid.moveSpeed ?? defaultMoveSpeed }} 格/秒</output>
          </label>
        </template>
        <div v-if="selectedMark || ['brush', 'cone'].includes(tool) || mode === 'light'" class="swatches">
          <button v-for="color in colors" :key="color" :title="color" :aria-label="color"
            :style="{ background: color }" :class="{ chosen: color === style.color }"
            @click="changeStyle({ color })" />
          <label class="picker" title="自定颜色">
            <Icon name="pipette" :size="16" />
            <input aria-label="自定颜色" type="color" :value="style.color"
              @input="changeStyle({ color: ($event.target as HTMLInputElement).value }, true)"
              @change="changeStyle({ color: ($event.target as HTMLInputElement).value })" />
          </label>
        </div>
        <template v-if="selectedMark || ['brush', 'cone'].includes(tool)">
          <div class="settings-group stroke-options">
            <template v-if="!labelMode">
              <StrokeOptions :dash="style.dash" @change="changeStyle({ dash: $event })" />
              <button v-if="!['line', 'arrow', 'beam'].includes(shape) || (shape === 'beam' && cam.pitch < 90 && style.volume !== false)" title="填充" aria-label="填充"
                :class="{ active: filled }" :aria-pressed="filled" @click="changeStyle({ fill: !filled })">
                <Icon name="paint-bucket" :size="16" />
              </button>
            </template>
            <button title="正片叠底" aria-label="正片叠底" :aria-pressed="!!style.blend"
              :class="{ active: style.blend }" @click="changeStyle({ blend: !style.blend })"><Icon name="blend" :size="16" /></button>
          </div>
          <div class="settings-group sliders">
            <StripRange v-if="labelMode" label="字号" icon="type" :min="6" :max="Math.max(100, style.fontSize || 0)"
              :value="selectedMark ? fontSize(selectedMark) : ink.fontSize"
              @change="(fontSize: number, preview: boolean) => changeStyle({ fontSize }, preview)" />
            <StripRange v-else label="线宽" icon="paintbrush" :min="1" :max="48" :value="style.width"
              @change="(width: number, preview: boolean) => changeStyle({ width }, preview)" />
            <StripRange label="不透明度" icon="contrast" :min="5" :max="100" percent :value="(style.opacity ?? 1) * 100"
              @change="(v: number, preview: boolean) => changeStyle({ opacity: v / 100 }, preview)" />
          </div>
        </template>
        <template v-if="tool === 'fog'">
          <StripRange v-if="mode.endsWith('Brush')" label="迷雾笔刷" icon="paintbrush" :min="15" :max="400"
            :value="ink.brush" @change="ink.brush = $event" />
          <button class="fog-action" title="遮盖全图" aria-label="遮盖全图" @click="update({ op: 'draw', mark: {
            kind: 'fog', color: '#080c13', width: 2, points: [{ x: 0, y: 0 }, { x: state.board.width, y: state.board.height }],
          } })"><Icon name="cloud-fog" :size="15" />遮盖全图</button>
          <button class="danger fog-action" :title="confirm === 'clearFog' ? '确认清除' : '清除手动迷雾'" @click="danger('clearFog')">
            <Icon :name="confirm === 'clearFog' ? 'check' : 'cloud-off'" :size="15" />
            {{ confirm === 'clearFog' ? '确认清除' : '清除手绘' }}
          </button>
        </template>
        <WallRepair v-if="tool === 'wall' && gm && mode === 'repair'" :state="state" :api="api"
          :cam="cam" :scope="repairScope" @focus="focus" @close="choose('wall')" />
        <template v-else-if="tool === 'wall' && gm">
          <div v-if="!layerSelection.length" class="settings-group stroke-options">
            <StrokeOptions :dash="wallDash" @change="setWallDash" />
          </div>
          <button
            class="fog-action"
            role="switch"
            :aria-checked="!!scene.allowPlayerDoors"
            :class="{ active: !!scene.allowPlayerDoors }"
            title="开启后，非GM玩家可点击视野内的门图标开关门（默认关闭）"
            @click="togglePlayerDoors"
          >
            <Icon :name="scene.allowPlayerDoors ? 'door-open' : 'lock'" :size="15" />
            {{ scene.allowPlayerDoors ? '非GM开门：开' : '非GM开门：关' }}
          </button>
          <button class="fog-action" @click="startRepair">
            <Icon name="magnet" :size="16" />接缝检测
          </button>
          <button class="fog-action" @click="wallTransfer = true">
            <Icon name="square-code" :size="16" />墙体 JSON / DD2VTT
          </button>
        </template>
        <section v-if="tool === 'light' || tool === 'fog'" class="vision" aria-label="迷雾与光照">
          <div>
            <button role="switch" aria-label="启用迷雾" :aria-checked="scene.fogEnabled !== false"
              @click="light('fogEnabled', scene.fogEnabled === false)">启用迷雾</button>
            <button @click="api.togglePreview"><Icon name="eye" :size="15" />玩家视角</button>
          </div>
          <div v-if="confirm === 'disable'" class="warning" role="alert">
            玩家将看到全图
            <button class="danger" @click="light('fogEnabled', false)">确认关闭</button>
            <button @click="confirm = ''">取消</button>
          </div>
          <div>
            <span>视野</span>
            <button :class="{ active: !scene.dynamic }" :aria-pressed="!scene.dynamic" @click="light('dynamic', false)">仅手绘</button>
            <button :class="{ active: scene.dynamic }" :aria-pressed="scene.dynamic" @click="light('dynamic', true)">动态视野</button>
          </div>
          <div v-if="scene.dynamic">
            <span>照明</span>
            <button :class="{ active: !scene.dark }" :aria-pressed="!scene.dark" @click="light('dark', false)">全局照明</button>
            <button :class="{ active: scene.dark }" :aria-pressed="scene.dark" @click="light('dark', true)">仅光源</button>
          </div>
          <div aria-live="polite">
            <span v-if="scene.fogEnabled === false">已关闭 · 玩家可见全图</span>
            <span v-else-if="!scene.dynamic">仅手绘遮挡</span>
            <span v-else-if="!eyes" class="warning">无棋子提供队伍视野</span>
            <span v-else-if="scene.dark && !lights" class="warning">无已点亮光源</span>
            <span v-else>视野 {{ eyes }} · 光源 {{ lights }}</span>
            <button class="danger" @click="danger('reset')"><Icon name="rotate-ccw" :size="14" />
              {{ confirm === 'reset' ? '确认重置' : '重置探索' }}</button>
          </div>
        </section>
      </ToolStrip>
      <WallTransfer v-if="wallTransfer && gm" :api="api" :state="state" @close="wallTransfer = false" />
      <TokenHud v-if="menu && !menu.form && selected.length && !state.preview" :key="menu.tokens.map((t) => t.id).join()"
        :menu="menu" :gm="gm" :api="api" :cam="cam" :over="over" :grid="grid" :displayed="displayed"
        @form="openForm" @inspect="inspect()" @batch="batch($event)" @close="menu = undefined" />
      <QuickEdit v-if="menu?.form && selected.length && !state.preview" :menu="menu" :gm="gm" :api="api"
        @join="join" @inspect="inspect()" @batch="batch($event, menu.tokens)" @close="menu = undefined" />
      <section
        v-if="panel === 'piece' && draft && selected.some((t) => t.id === draft?.id)"
        class="float inspector right"
      >
        <div class="row">
          <img
            class="avatar"
            :src="url(state.catalog.assets.find((a) => a.id === draft?.asset))"
            alt=""
          /><strong class="grow">棋子属性</strong
          ><button title="关闭" @click="panel = ''"><Icon name="x" /></button>
        </div>
        <label>名称<input v-model="draft.name" maxlength="64" /></label>
        <CharacterField v-if="gm" :key="draft.id" :api="api" :token="draft" @change="draft.identityId = $event" />
        <StandeeField :key="draft.id" :api="api" :value="draft.standee" :portrait="sourceAsset?.portrait"
          @change="draft.standee = $event" @busy="uploadingArt = $event" />
        <label>文字标签<input v-model="draft.label" maxlength="64" /></label>
        <label>状态标记<input v-model="draft.mark" maxlength="16" /></label>
        <label
          >尺寸（格）<input type="number" step="any" min=".25" max="20" v-model.number="draft.size"
        /></label>
        <label>高度（格）<input type="number" step=".5" min="-100" max="100" v-model.number="draft.elevation" /></label>
        <label
          >朝向 {{ draft.rotation }}°<input type="range" min="-360" max="360" v-model.number="draft.rotation"
        /></label>
        <label>仰角 {{ draft.tilt }}°<input type="range" :min="-maxTokenTilt" :max="maxTokenTilt" v-model.number="draft.tilt" /></label>
        <label>层级<input type="number" v-model.number="draft.layer" /></label>
        <label>携带光源<input type="checkbox" v-model="draft.lit" /></label>
        <template v-if="draft.lit">
          <label>明亮半径（格）<input type="number" v-model.number="draft.light" min="0" max="100" /></label>
          <label>微光半径（格）<input type="number" v-model.number="draft.dim" min="0" max="100" /></label>
          <label>光源颜色<input type="color" v-model="draft.lightColor" /></label>
        </template>
        <template v-if="gm">
          <label>视野距离（格）<input type="number" min="0" max="100" v-model.number="draft.sight" /></label>
          <label>提供队伍视野<input type="checkbox" v-model="draft.shareVision" /></label>
          <label v-if="draft.sight"
            >视野角度 {{ draft.angle }}°<input type="range" min="1" max="360" v-model.number="draft.angle"
          /></label>
          <label>先攻修正<input type="number" v-model.number="draft.modifier" /></label>
          <div class="row">
            <label>锁定<input type="checkbox" v-model="draft.locked" /></label
            ><label>隐藏<input type="checkbox" v-model="draft.hidden" /></label>
          </div>
        </template>
        <div class="row">
          资源条<button
            title="添加资源"
            :disabled="draft.bars.length >= 6"
            @click="
              draft.bars.push({
                name: ['HP', 'MP', '护盾'][draft.bars.length] || '资源',
                value: 10,
                max: 10,
                color: colors[(draft.bars.length + 1) % colors.length],
              })
            "
          >
            <Icon name="plus" />
          </button>
        </div>
        <div class="row bars" v-for="(bar, i) in draft.bars" :key="i">
          <input type="color" v-model="bar.color" aria-label="资源颜色" /><input
            v-model="bar.name"
            maxlength="16"
            aria-label="资源名"
          />
          <input type="number" v-model.number="bar.value" aria-label="当前值" />/<input
            type="number"
            min="1"
            v-model.number="bar.max"
            aria-label="最大值"
          />
          <button
            v-if="gm"
            title="仅 GM 可见"
            :class="{ active: bar.private }"
            @click="bar.private = !bar.private"
          >
            <Icon :name="bar.private ? 'eye-off' : 'eye'" :size="14" />
          </button>
          <button title="移除资源" @click="draft.bars.splice(i, 1)"><Icon name="minus" /></button>
        </div>
        <button class="primary" :disabled="uploadingArt" @click="apply">保存棋子</button>
        <div v-if="sourceAsset && state.canEdit && !state.preview && !uploadingArt" class="row">
          <button v-if="state.libraryManager || sourceAsset.owner === state.uid" @click="templateMode = 'update'">
            <Icon name="save" :size="15" />更新原模板
          </button>
          <button @click="templateMode = 'copy'"><Icon name="copy" :size="15" />另存为新模板</button>
          <TokenTemplate v-if="templateMode" :api="api" :assets="[sourceAsset]" :piece="draft"
            :save-as="templateMode === 'copy'" @close="templateMode = ''" />
        </div>
      </section>
      <footer class="bottom-bars">
      <div class="float history row">
        <button class="fold" :aria-expanded="bars.bottom" :title="bars.bottom ? '收起底部栏' : '展开底部栏'"
          :aria-label="bars.bottom ? '收起底部栏' : '展开底部栏'" @click="bars.bottom = !bars.bottom">
          <Icon v-if="!bars.bottom" name="panel-bottom" />
          <Icon :name="bars.bottom ? 'chevron-down' : 'chevron-up'" :size="15" />
        </button>
        <template v-if="bars.bottom && state.canEdit && !state.preview">
          <button title="撤销" :disabled="!state.undo || terrainBusy || terrainPreview" @click="update({ op: 'undo' })">
            <Icon name="undo-2" />
          </button>
          <button title="重做" :disabled="!state.redo || terrainBusy || terrainPreview" @click="update({ op: 'redo' })">
            <Icon name="redo-2" />
          </button>
        </template>
      </div>
      <div v-if="bars.bottom && state.canEdit && !state.preview" class="float dock row">
        <button v-if="gm" :class="{ active: panel === 'maps' }" title="地图" @click="open('maps')">
          <Icon name="map" /><span>地图</span>
        </button>
        <button title="棋子" :class="{ active: panel === 'assets' }" @click="open('assets')">
          <Icon name="users" /><span>棋子</span>
        </button>
        <button title="收藏" :class="{ active: panel === 'favorites' }" @click="open('favorites')">
          <Icon name="star" /><span>收藏</span>
        </button>
      </div>
      <div v-if="bars.bottom" class="float zoom row">
        <button title="缩小" @click="zoom(1 / 1.25)"><Icon name="minus" /></button>
        <button class="percent" title="适应地图" @click="fit">{{ Math.round(cam.z * 100) }}%</button>
        <button title="放大" @click="zoom(1.25)"><Icon name="plus" /></button>
        <button title="居中" @click="fit"><Icon name="maximize" :size="16" /></button>
      </div>
      </footer>
      <Transition
        ><Library
          v-if="['maps', 'assets', 'favorites'].includes(panel)"
          :api="api"
          :tab="panel"
          :numbering="numbering"
          @numbering="numbering = $event"
          @drag-tokens="startDrag"
          @end-drag="endDrag"
          @tab="panel = $event"
          @close="panel = ''"
          @spawn="addToken"
      /></Transition>
      <DeploymentPreview v-if="deployment" :request="deployment" :state="state" :cam="cam"
        :initial="formation" :spawn="spawn" :numbering="numbering" :world="world" :zoom="zoom"
        @placed="formation = $event; deployment = undefined" @cancel="deployment = undefined" />
      <Notebook :api="api" :gm="state.gm" :uid="state.uid" @offset="notesOffset = $event" />
      <div v-if="message || syncError" class="status float" role="status">
        {{ message || syncError }}
        <button v-if="!message && syncError" @click="api.start">重新加载</button>
      </div>
    </template>
  </main>
</template>
