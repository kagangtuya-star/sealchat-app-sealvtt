import { computed, onBeforeUnmount, onMounted, reactive, ref, watch, type Ref } from 'vue'
import type { connection } from './connection'
import type { Numbering, Placement } from './deployment'
import { doorAt, effectiveMarks, hitDrawing, layerOf, pieceLayout, render, snap, terrainColors, type Overlay } from './render'
import { snapCorner } from './gridGeometry'
import { anchorAt, bodyOffset, defaultView, fitZoom, pieceAnchor, poses, projection, stepMotion, viewAngles, type Camera, type View } from './projection'
import { corners, markHandle, transformMark } from './markGeometry'
import { volumeOffset } from './spatial'
import { cellAt, encodeHeights, groundHeight, heights, terrainBudget, terrainGrid, type Terrain } from './terrain'
import { defaultBrush, selectRegion, terrainStroke } from './terrainBrush'
import { terrainPoint } from './terrainMesh'
import { appendWaypoint, pathBlocked, resolveMove, wallColliders, type Waypoint } from './collision'
import { wallCapacity } from './geometry'
import { groupDelta, inLayer, inside, inSelectionBox, joinedWalls, layerHit, transformedPoints, type LayerChange } from './layerSelection'
import {
  clamp, defaultChaseSpeed, defaultWeather, distance, hits, isText, maxTokenTilt, privileged, fogs, walls, type Collider, type Mark, type Piece, type Point,
} from './model'
import shortcuts from './legacy/shortcuts'

export const tools = [
  ['select', 'mouse-pointer-2', '选择 · S'],
  ['pan', 'hand', '平移 · W'],
  ['brush', 'pencil', '绘制 · D'],
  ['measure', 'ruler', '测距 · M'],
  ['cone', 'shapes', '范围模板 · A'],
  ['ping', 'map-pin', '指示 · Q'],
  ['fog', 'cloud-fog', '迷雾层 · F'],
  ['wall', 'wall-brick', '墙体层 · 墙体与门窗'],
  ['terrain', 'layers', '地形 · 区块高度'],
  ['light', 'sun', '光照层 · 光源'],
  ['weather', 'cloud-rain', '天气'],
  ['grid', 'grid-3x3', '地图设置 · 网格与移动速度'],
]
export const choices: Record<string, string[][]> = {
  terrain: [
    ['terrain', '地形笔刷'], ['terrainRect', '矩形高台'], ['terrainStairs', '阶梯'],
    ['terrainCut', '半格斜切'], ['terrainWand', '魔棒选区'], ['terrainPick', '吸取高度'], ['terrainErase', '擦平地形'],
  ],
  brush: [
    ['brush', '画笔'],
    ['paint', '涂抹'],
    ['line', '直线'],
    ['arrow', '箭头'],
    ['rect', '矩形'],
    ['circle', '圆形'],
    ['triangle', '三角'],
    ['polygon', '多边形'],
    ['text', '文字'],
    ['note', '便签'],
    ['erase', '橡皮'],
    ['moveMark', '选择与移动'],
  ],
  cone: [
    ['cone', '锥形'],
    ['circle', '圆形'],
    ['ring', '环形'],
    ['rect', '矩形'],
    ['beam', '直线'],
    ['moveMark', '选择与移动'],
  ],
  fog: [
    ['fog', '区域'],
    ['fogBrush', '画笔'],
    ['fogPoly', '多边形'],
    ['reveal', '揭开'],
    ['revealBrush', '擦除'],
    ['revealPoly', '裁切'],
    ['toggle', '切换'],
  ],
  wall: [
    ['selectLayer', '选择墙体'],
    ['wall', '墙体'],
    ['wallPath', '连续画墙'],
    ['door', '门'],
    ['window', '窗'],
    ['toggle', '开关'],
    ['erase', '移除'],
  ],
  light: [
    ['selectLayer', '选择光源'],
    ['light', '光源'],
    ['toggle', '开关'],
    ['erase', '移除'],
  ],
  ping: [
    ['ping', '标记'],
    ['laser', '激光笔'],
    ['sketch', '临时轨迹'],
  ],
  grid: [
    ['grid', '拖动对齐'],
    ['calibrate', '选参考格'],
  ],
}
export const toolIcons: Record<string, string> = {
  terrain: 'paintbrush', terrainRect: 'square', terrainStairs: 'rows-2', terrainCut: 'triangle',
  terrainPick: 'pipette', terrainWand: 'sparkles', terrainErase: 'eraser',
  selectLayer: 'mouse-pointer-2',
  brush: 'pencil', paint: 'paintbrush', line: 'slash', arrow: 'arrow-up-right', rect: 'square',
  circle: 'circle', triangle: 'triangle', polygon: 'octagon', text: 'type', note: 'sticky-note',
  erase: 'eraser', moveMark: 'mouse-pointer-2', cone: 'cone', ring: 'circle-dot', beam: 'rectangle-horizontal',
  fog: 'cloud-fog', fogBrush: 'paintbrush', fogPoly: 'lasso', reveal: 'square-dashed', revealBrush: 'eraser',
  revealPoly: 'lasso-select', toggle: 'toggle-left', wall: 'wall-brick', door: 'door-open',
  window: 'square-split-vertical', light: 'sun', ping: 'map-pin', laser: 'target', sketch: 'pen-tool',
  grid: 'move', calibrate: 'scan-eye', wallPath: 'polygon',
}
const copy = <T>(t: T): T => JSON.parse(JSON.stringify(t))
type TokenHit = { t: Piece; bar?: number; field?: 'label' | 'mark' }
// `form` swaps the token HUD for the batch form, which keeps the versions it opened with.
export type QuickMenu = Point & Omit<TokenHit, 't'> & { tokens: Piece[]; form?: boolean }
export function interaction(api: ReturnType<typeof connection>, canvas: Ref<HTMLCanvasElement | undefined>) {
  const { state, update, live, call, tell } = api
  const gm = computed(() => !!state.value?.gm && !state.value.preview)
  const view = reactive(defaultView())
  try {
    const data = JSON.parse(localStorage.getItem('sealchat-vtt.view') || '{}')
    if (['top', 'tilted', 'isometric'].includes(data.mode)) view.mode = data.mode
    if (Number.isInteger(data.turn)) view.turn = (data.turn % 4 + 4) % 4
    if (Number.isFinite(data.pitch)) view.pitch = clamp(data.pitch, 25, 70)
    view.walls = data.walls !== false
    view.cutaway = data.cutaway !== false
    view.backdrop = data.backdrop !== false
    view.bubbles = data.bubbles !== false
    view.lightBase = data.lightBase === true
  } catch { /* Sandboxed embeds can keep preferences in memory. */ }
  const cam = reactive<Camera>({ x: 0, y: 0, z: 1, ...viewAngles(view), walls: view.walls, cutaway: view.cutaway, lightBase: view.lightBase })
  const chaseSpeed = ref(defaultChaseSpeed)
  const over = reactive<Overlay>({
    layer: 'play',
    selected: [],
    layerIds: [],
    pending: [],
    drag: {},
    committing: {},
    measure: [],
    spatial: false,
    live: { moving: [], signals: [] },
    hover: '',
    hoverDoor: undefined,
    blocked: false,
    cursors: true,
  })
  const tool = ref('select'),
    mode = ref('select'),
    panel = ref(''),
    menu = ref<QuickMenu>(),
    draft = ref<Piece>()
  const wallDash = ref('solid')
  const ruler = reactive({ snap: true, append: false, start: 0, end: 0 })
  function undoMeasure() {
    if (gesture) return
    if (over.measure.length <= 2) over.measure = []
    else over.measure.pop()
  }
  function setWallDash(dash: string) {
    wallDash.value = dash
    if (mode.value === 'wallPath' && over.draft) over.draft.dash = dash
  }
  const ink = reactive({
    color: '#f8c763',
    width: 4,
    fill: false,
    templateFill: true,
    templateSnap: true,
    volume: true,
    elevation: 0,
    thickness: 1,
    // Caption for the next area template; the field edits the selected template instead.
    caption: '',
    dash: 'solid',
    fontSize: 24,
    brush: 75,
    opacity: 1,
    blend: false,
  })
  const predicted = (t: Piece) => over.committing[t.id] ? { ...t, ...over.committing[t.id] } : t
  const selected = computed(() => state.value?.scene.pieces.filter((t) => over.selected.includes(t.id)).map(predicted) || [])
  const additive = ref(false), boxMode = ref(false), linkEnds = ref(true)
  const layerMarks = computed(() => mode.value === 'selectLayer' && gm.value
    ? state.value!.scene.marks.filter(m => inLayer(m, tool.value)) : [])
  const layerSelection = computed(() => {
    const ids = new Set(over.layerIds)
    return layerMarks.value.filter(m => ids.has(m.id))
  })
  function batchMarks(change: LayerChange, list = layerSelection.value) {
    if (!gm.value || !list.length || mode.value !== 'selectLayer') return
    if ('move' in change && !change.move.x && !change.move.y) return
    const items = list.map(({ id, version }) => ({ id, version }))
    return update({ op: 'batchMarks', layer: tool.value, items, change })
  }
  function layerTarget(p: Point, touch: boolean) {
    const single = layerSelection.value.length === 1 ? layerSelection.value[0] : undefined
    const hit = layerHit(layerMarks.value, p, cam.z, touch)
    if (single && !(hit?.kind === 'light')) {
      const handle = single.points.findIndex((q, i) =>
        (single.kind !== 'light' || i === 1) && distance(p, q) * cam.z <= (touch ? 16 : 8))
      if (handle >= 0) return { hit: single, handle }
    }
    return { hit, handle: -1 }
  }
  const marks = computed(() => effectiveMarks(state.value?.scene.marks || [], over))
  const selectedMark = computed(() => over.editing || (over.selectedMark?.startsWith('~')
    ? undefined : marks.value.find(m => m.id === over.selectedMark)))
  watch([tool, gm], () => {
    over.layer = gm.value ? layerOf(tool.value) : 'play'
    over.hoverDoor = undefined
    if (over.layer !== 'play') over.hover = ''
  })
  watch(() => mode.value === 'select' && !!state.value?.canEdit && !state.value.preview &&
    selected.value.length === 1 && (gm.value || !selected.value[0].locked), v => over.handles = v)
  watch(() => menu.value && !menu.value.form && menu.value.tokens.length === 1 ? menu.value.tokens[0].id : undefined,
    id => over.hud = id)
  const grid = computed(() => over.grid || state.value!.scene.grid)
  const center = () => ({ x: (canvas.value?.clientWidth || 0) / 2, y: (canvas.value?.clientHeight || 0) / 2 })
  const plane = computed(() => projection(cam))
  const flat = (p: Point) => plane.value.unproject(p)
  const world = (p: Point) => state.value
    ? terrainPoint(state.value.scene.terrain, state.value.board, plane.value, p) : flat(p)
  const surface = (p: Point) => plane.value.project(p, groundHeight(state.value?.scene.terrain, p))
  const bounded = (p: Point) => ({
    x: clamp(p.x, 0, state.value!.board.width),
    y: clamp(p.y, 0, state.value!.board.height),
  })
  const position = (e: PointerEvent) => bounded(world({ x: e.clientX, y: e.clientY }))
  function templatePoint(p: Point, e: PointerEvent, draft?: Mark) {
    const gridNow = grid.value
    if (!ink.templateSnap || !gridNow.snap || gridNow.type === 'none' || e.ctrlKey || e.metaKey) return p
    if (!draft || draft.kind === 'rect') return bounded(snapCorner(p, gridNow))

    const a = draft.points[0]
    const length = distance(a, p)
    if (!length) return a
    const cells = Math.round(length / gridNow.size)
    const along = (count: number) => ({
      x: a.x + (p.x - a.x) * count * gridNow.size / length,
      y: a.y + (p.y - a.y) * count * gridNow.size / length,
    })
    const end = along(cells)
    // Only rounding up can take the bounded pointer past the board edge.
    return distance(end, bounded(end)) > 1e-8 ? along(cells - 1) : bounded(end)
  }
  let frame = 0,
    animation = 0,
    lastFocus = '',
    lastSignal = 0,
    long = 0,
    localTimer = 0
  function redraw() {
    if (!frame)
      frame = requestAnimationFrame(now => {
        frame = 0
        if (canvas.value && state.value) {
          if (steps.active()) stepTime.value = now
          render(canvas.value, state.value, cam, over, displayed.value, redraw,
            over.terrainEdit && !terrainPreview.value ? { mode: mode.value, brush, painting: gesture?.kind === 'paintTerrain' } : undefined)
          if (steps.active()) redraw()
        }
      })
  }
  const flatTool = computed(() => ['grid', 'wall', 'light', 'fog'].includes(tool.value))
  let turnFrame = 0
  let fittingTurn = false
  let lastRaised: View['mode'] = view.mode === 'top' ? 'tilted' : view.mode
  function orient(instant = false, mid = center()) {
    cancelAnimationFrame(turnFrame)
    cancelAnimationFrame(animation)
    const anchor = flat(mid), from = { ...cam }
    const target = viewAngles(view, flatTool.value)
    const diff = ((target.yaw - from.yaw + 540) % 360 + 360) % 360 - 180
    const board = state.value?.board
    const terrain = state.value?.scene.terrain
    const viewport = center()
    fittingTurn = !!board && mid.x === viewport.x && mid.y === viewport.y &&
      (turnFrame ? fittingTurn : Math.abs(fitZoom(cam, board, mid, terrain) - cam.z) < 0.0001)
    const end = fittingTurn && board ? fitZoom({ ...cam, ...target }, board, mid, terrain) : cam.z
    const start = performance.now()
    function step(now: number) {
      const t = clamp((now - start) / 300, 0, 1)
      const a = t * t * (3 - 2 * t)
      cam.yaw = t === 1 ? target.yaw : from.yaw + diff * a
      cam.pitch = from.pitch + (target.pitch - from.pitch) * a
      cam.z = from.z + (end - from.z) * a
      Object.assign(cam, anchorAt(cam, anchor, mid))
      turnFrame = t < 1 ? requestAnimationFrame(step) : 0
    }
    if (instant || !board || (!diff && from.pitch === target.pitch) ||
        matchMedia('(prefers-reduced-motion: reduce)').matches) step(start + 300)
    else turnFrame = requestAnimationFrame(step)
  }
  function finishTurn() {
    if (turnFrame) orient(true)
  }
  function setView(patch: Partial<View>, instant = false, anchor?: Point) {
    if (gesture || pointers.size) return
    Object.assign(view, patch)
    if (view.mode !== 'top') lastRaised = view.mode
    cam.walls = view.walls
    cam.cutaway = view.cutaway
    cam.lightBase = view.lightBase
    if ('mode' in patch || 'turn' in patch || 'pitch' in patch) orient(instant, anchor)
    try { localStorage.setItem('sealchat-vtt.view', JSON.stringify(view)) } catch { /* Session only. */ }
  }
  watch(flatTool, flat => orient(flat))
  function fit() {
    if (!state.value || !canvas.value) return
    finishTurn()
    cancelAnimationFrame(animation)
    const { width, height } = state.value.board,
      p = center()
    cam.z = fitZoom(cam, state.value.board, p, state.value.scene.terrain)
    Object.assign(cam, anchorAt(cam, { x: width / 2, y: height / 2 }, p))
  }
  function zoom(factor: number, p = center()) {
    finishTurn()
    cancelAnimationFrame(animation)
    const a = flat(p)
    cam.z = clamp(cam.z * factor, 0.01, 10)
    Object.assign(cam, anchorAt(cam, a, p))
  }
  function focus(p: Point, z = cam.z) {
    finishTurn()
    cancelAnimationFrame(animation)
    const from = { ...cam },
      t = performance.now(),
      dest = anchorAt({ ...cam, z }, p, center())
    function animate(now: number) {
      const a = 1 - Math.pow(1 - clamp((now - t) / 220, 0, 1), 3)
      cam.x = from.x + (dest.x - from.x) * a
      cam.y = from.y + (dest.y - from.y) * a
      cam.z = from.z + (z - from.z) * a
      if (a < 1) animation = requestAnimationFrame(animate)
    }
    animation = requestAnimationFrame(animate)
  }
  function locate(id: string) {
    const p = state.value?.scene.pieces.find((t) => t.id === id)
    if (p) {
      if (mode.value === 'selectLayer') choose('select')
      over.selectedMark = undefined
      menu.value = undefined
      over.selected = [p.id]
      const pose = displayed.value.find(v => v.t.id === id)
      focus(pose && (p.elevation || pose.base) ? flat({ x: pose.body.x, y: (pose.body.y + pose.ground.y) / 2 }) : p)
    }
  }
  function closeUp() {
    if (gesture || pointers.size) return
    const target = displayed.value.find(p => p.t.id === over.selected[0])
    if (!target) return fit()
    finishTurn()
    const t = target.t
    const z = clamp(Math.max(cam.z, 56 / (t.size * grid.value.size)), .01, 10)
    const pose = pieceAnchor(t, t.size * grid.value.size * .46 * z, !!t.standee, plane.value,
      (t.elevation || 0) * grid.value.size * z, target.base)
    const offset = (pose.ground.y - pose.body.y) / 2
    focus(flat({ x: pose.ground.x, y: pose.ground.y - offset * cam.z / z }), z)
  }
  function signal(kind: string, p: Point, points?: Point[], echo = true) {
    if (!state.value?.canEdit || state.value.preview) return
    const now = performance.now()
    if (!['ping', 'focus'].includes(kind) && now - lastSignal < 32) return
    lastSignal = now
    api.send({ op: 'signal', kind, ...bounded(p), points: points?.slice(-100), zoom: cam.z })
    if (echo && kind !== 'cursor' && kind !== 'focus') {
      over.local = { ...p, kind, points, user: state.value.uid } as Point
      clearTimeout(localTimer)
      localTimer = window.setTimeout(() => (over.local = undefined), 950)
    }
  }
  function patch(t: Piece, values: Partial<Piece>) {
    return update({ op: 'batch', items: [{ id: t.id, version: t.version, patch: values }] })
  }
  function openForm() {
    if (menu.value) menu.value = { ...menu.value, form: true, tokens: selected.value }
  }
  function batch(action: string, pieces = selected.value) {
    menu.value = undefined
    return update({ op: 'batch', items: pieces.map(({ id, version }) => ({ id, version })), [action]: true })
  }
  async function spawn(items: Placement[], numbering: Numbering) {
    const { board, catalogRevision } = state.value!
    const r = await update({ op: 'spawn', items, numbering, catalogRevision })
    if (r && state.value?.board.id === board.id) {
      over.selected = r.id
      choose('select')
    }
    return !!r
  }
  function inspect(t = selected.value[0]) {
    menu.value = undefined
    if (t) {
      draft.value = copy(t)
      draft.value.elevation ??= 0
      draft.value.tilt ??= 0
      panel.value = 'piece'
    }
  }
  async function apply() {
    const t = draft.value!
    const {
      name,
      label,
      size,
      rotation,
      layer,
      mark,
      bars,
      light,
      sight,
      modifier,
      hidden,
      locked,
      dim,
      lit,
      lightColor,
      angle,
    } = t
    const res = await patch(t, {
      standee: t.standee || '',
      elevation: t.elevation ?? 0,
      tilt: t.tilt ?? 0,
      name,
      label,
      size,
      rotation,
      layer,
      mark,
      bars,
      light,
      dim,
      lit,
      lightColor,
      ...(gm.value ? { sight, angle, shareVision: t.shareVision, modifier, hidden, locked, identityId: t.identityId } : {}),
    })
    if (res) panel.value = ''
  }
  let gesture: any,
    space = false,
    alt = false,
    clipboard: string[] = [],
    poly: Point[] = [],
    trail: Point[] = []
  const pointers = new Map<number, Point>()
  function pinch() {
    const [a, b] = pointers.values()
    return { span: distance(a, b), angle: Math.atan2(b.y - a.y, b.x - a.x),
      center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } }
  }
  let pinchStart: ReturnType<typeof pinch> | undefined
  let restoreTouch: (() => void) | undefined
  function beginTouch() {
    const selected = over.selected, mark = over.selectedMark, layerIds = over.layerIds
    const measure = over.measure.slice(), vertices = poly.slice(), draft = poly.length ? over.draft : undefined
    restoreTouch = () => {
      over.selected = selected
      over.selectedMark = mark
      over.layerIds = layerIds
      over.measure = measure
      poly = vertices
      over.draft = draft
    }
  }
  function cancelTouch() {
    const restore = restoreTouch
    const navigating = !!pinchStart || (gesture?.kind === 'pan' && gesture.anchor)
    if (navigating) {
      pinchStart = undefined
      gesture = null
      return
    }
    cancel()
    restore?.()
  }
  const commits = new Map<string, Promise<boolean>>()
  let generation = 0
  const collisionMap = computed((): Collider[] => {
    if (!state.value) return []
    return gm.value ? wallColliders(state.value.scene.marks) : state.value.scene.colliders || []
  })
  const activeColliders = () => collisionMap.value
  const brush = reactive(defaultBrush())
  watch(brush, redraw)
  const terrainPreview = ref(false)
  const terrainBusy = ref(false)
  const lattice = computed(() => state.value?.scene.terrain ?? terrainGrid(state.value!.board, grid.value))
  const terrain = computed(() => over.terrain ?? lattice.value)
  let publishing: Promise<boolean> | undefined
  function resetTerrain() {
    terrainPreview.value = false
    over.terrain = undefined
    over.terrainHover = undefined
  }
  function publishTerrain(next: Terrain) {
    if (next.data.length > terrainBudget) {
      tell('地形数据已满，请简化地形')
      resetTerrain()
      return
    }
    const pending = publishing, epoch = generation
    const board = state.value!.board.id
    terrainPreview.value = false
    terrainBusy.value = true
    over.terrain = { ...next, version: next.version + 1 }
    const write = async () => {
      if (pending && !await pending) return false
      if (epoch !== generation || !gm.value || state.value?.board.id !== board) return false
      return !!await update({ op: 'terrain', terrain: next })
    }
    const commit = publishing = write()
    void commit.then(ok => {
      if (publishing !== commit) return
      publishing = undefined
      terrainBusy.value = false
      if (!ok && gesture?.kind === 'paintTerrain') cancel()
      if (gesture?.kind !== 'paintTerrain' && !terrainPreview.value) over.terrain = undefined
    })
  }
  function terrainStyle(change: Partial<Pick<Terrain, 'material' | 'color' | 'patternScale'>>) {
    if (!gm.value || gesture || terrainPreview.value) return
    const t = terrain.value
    const next = { ...t, ...change, data: t.data || encodeHeights(heights(t)) }
    if (next.material !== t.material || next.color !== t.color || next.patternScale !== t.patternScale) publishTerrain(next)
  }
  function region(t: Terrain, seed?: number) {
    try {
      return selectRegion(t, terrainColors(state.value!.board, t, redraw), activeColliders(), brush.tolerance, seed)
    } catch (e) {
      tell(e instanceof Error ? e.message : '地图取色失败')
    }
  }
  function autoTerrain() {
    if (!gm.value || gesture || terrainBusy.value) return
    if (terrainPreview.value) return publishTerrain(terrain.value)
    const t = terrain.value, cells = region(t)
    if (!cells) return
    if (!cells.length) return tell('未识别到外围暗区，可调高识别阈值')
    const next = terrainStroke(t, cells[0], 'terrain', { ...brush, action: 'set' }, cells)(cells[0])
    if (!next || next.data === t.data) return tell('地形没有变化')
    if (next.data.length > terrainBudget) return tell('识别结果超出地形容量，请降低阈值')
    terrainPreview.value = true
    over.terrain = next
  }
  function paintTerrain(p: Point, sample = false) {
    if (!gm.value || terrainPreview.value) return
    const t = terrain.value, i = cellAt(t, p)
    if (i < 0) return
    if (sample || mode.value === 'terrainPick') {
      brush.level = heights(t)[i] & 31
      brush.action = 'set'
      if (!sample) mode.value = 'terrain'
      return
    }
    const cells = mode.value === 'terrainWand' ? region(t, i) : undefined
    if (mode.value === 'terrainWand' && !cells) return
    const run = terrainStroke(t, i, mode.value, { ...brush }, cells)
    gesture = { kind: 'paintTerrain', run, initial: t }
    over.terrain = run(i)
    over.terrainHover = i
  }
  function cancel() {
    if (gesture?.kind === 'paintTerrain') over.terrain = terrainBusy.value ? gesture.initial : undefined
    if (terrainPreview.value) resetTerrain()
    restoreTouch = undefined
    pinchStart = undefined
    over.destination = undefined
    over.blocked = false
    clearTimeout(long)
    if (gesture?.items) release(gesture)
    gesture = null
    over.drag = {}
    over.box = undefined
    over.layerDraft = undefined
    over.draft = undefined
    over.style = undefined
    over.measure = []
    poly = []
    menu.value = undefined
  }
  // The weather draft is compared with what it started from; leaving with changes needs a second try.
  let weatherBase = '',
    discard = false,
    discardTimer = 0
  const weatherDirty = () => !!over.weather && JSON.stringify(over.weather) !== weatherBase
  function resetWeather() {
    over.weather = copy(state.value!.scene.weather || defaultWeather())
    weatherBase = JSON.stringify(over.weather)
  }
  async function saveWeather(reseed = false) {
    if (!over.weather) return
    const result = await update({ op: 'weather', weather: over.weather, reseed })
    if (result && tool.value === 'weather') {
      resetWeather()
      tell('已应用天气')
    }
    return result
  }
  function choose(name: string, sub = name === 'wall' || name === 'light' ? 'selectLayer' : name) {
    if (name === 'terrain' && !gm.value) return
    if (tool.value === 'weather' && name !== 'weather' && weatherDirty() && !discard) {
      discard = true
      clearTimeout(discardTimer)
      discardTimer = window.setTimeout(() => (discard = false), 4000)
      tell('天气修改尚未应用，再操作一次将放弃修改')
      return
    }
    discard = false
    finishCaption()
    finishText()
    cancel()
    over.layerIds = []
    additive.value = boxMode.value = false
    over.selectedMark = undefined
    if (name !== 'select') over.selected = []
    if (tool.value !== name) {
      if (name === 'measure') {
        over.spatial = view.mode !== 'top'
        ruler.append = false
        ruler.start = ruler.end = 0
      }
      over.grid = name === 'grid' ? copy(state.value!.scene.grid) : undefined
      if (name === 'weather') resetWeather()
      else over.weather = undefined
    }
    tool.value = name
    over.terrainEdit = name === 'terrain'
    over.terrainHover = undefined
    mode.value = sub
    panel.value = ''
  }
  const physical = computed(() => state.value ? poses(state.value, over, grid.value, cam, plane.value) : [])
  const steps = stepMotion(), stepTime = ref(0)
  watch(physical, (next, prev) => {
    if (!plane.value.rise || !state.value?.scene.terrain?.data || over.terrainEdit ||
        matchMedia('(prefers-reduced-motion: reduce)').matches) steps.reset()
    else steps.move(prev, next, state.value.scene.terrain.size, performance.now())
  })
  const displayed = computed(() => steps.sample(physical.value, plane.value, stepTime.value))
  const activePose = computed(() => {
    const battle = state.value?.scene.battle
    return battle?.ids.length ? displayed.value.find(p => p.t.id === battle.current) : undefined
  })
  const postureTools = computed(() => mode.value === 'select' && !panel.value && !menu.value?.form &&
    state.value?.canEdit && !state.value.preview && selected.value.length > 0 &&
    selected.value.every(t => (gm.value || !t.locked) && !over.committing[t.id] && !over.drag[t.id] &&
      displayed.value.some(p => p.t.id === t.id)))
  type Axis = 'rotation' | 'tilt' | 'elevation'
  const axes = reactive<{ top: Axis; raised: Axis }>({ top: 'rotation', raised: 'elevation' })
  const axis = computed(() => cam.pitch === 90 ? axes.top : axes.raised)
  function pickAxis(field: Axis) {
    axes[cam.pitch === 90 ? 'top' : 'raised'] = field
  }
  const postureDrag = ref(false)
  const posturePieces = computed(() => selected.value.map(t => ({ ...t, ...over.posture?.[t.id] })))
  let timer: ReturnType<typeof setTimeout> | undefined
  let queue = Promise.resolve()
  type Edit = { field: Axis; ids: string[]; value: number; relative: boolean; epoch: number }
  let pending: Edit | undefined
  const sent: Edit[] = []
  function patches(edit: Edit, targets: Piece[]) {
    const { field, relative, value } = edit
    return targets.flatMap(t => {
      const start = t[field] || 0, raw = relative ? start + value : value
      const next = field === 'rotation' ? ((raw % 360) + 360) % 360 :
        field === 'tilt' ? clamp(raw, -maxTokenTilt, maxTokenTilt) : +clamp(raw, -100, 100).toFixed(2)
      return next === start ? [] : [{ id: t.id, version: t.version, patch: { [field]: next } }]
    })
  }
  function previewPosture() {
    const preview: NonNullable<Overlay['posture']> = {}
    for (const edit of pending ? [...sent, pending] : sent) {
      const pieces = state.value?.scene.pieces.filter(t => edit.ids.includes(t.id)) || []
      for (const item of patches(edit, pieces.map(t => ({ ...t, ...preview[t.id] }))))
        preview[item.id] = { ...preview[item.id], ...item.patch }
    }
    over.posture = preview
  }
  function finishPosture(cancelled = false) {
    clearTimeout(timer)
    postureDrag.value = false
    const edit = pending
    pending = undefined
    if (!edit || cancelled) return previewPosture()
    sent.push(edit)
    // Resolve versions after the previous acknowledgement, not on every wheel tick.
    queue = queue.then(async () => {
      if (edit.epoch !== generation || !state.value) return
      const targets = state.value.scene.pieces.filter(t => edit.ids.includes(t.id))
      if (targets.length !== edit.ids.length || targets.some(t => !gm.value && t.locked)) return
      const items = patches(edit, targets)
      if (items.length) await update({ op: 'batch', items })
    }).finally(() => {
      const index = sent.indexOf(edit)
      if (index >= 0) sent.splice(index, 1)
      previewPosture()
    })
    return queue
  }
  function adjustPosture(field: Axis, value: number, relative = true, source: 'drag' | 'step' | 'now' = 'step') {
    if (!postureTools.value || gesture || pointers.size || !Number.isFinite(value) || (postureDrag.value && source !== 'drag')) return
    pickAxis(field)
    if (pending && (pending.field !== field || source !== 'step' && !postureDrag.value || !relative || !pending.relative))
      finishPosture()
    if (pending) pending.value = source === 'drag' ? value : pending.value + value
    else pending = { field, value, relative, ids: [...over.selected], epoch: generation }
    postureDrag.value = source === 'drag'
    previewPosture()
    clearTimeout(timer)
    if (source === 'now' || !relative) return finishPosture()
    if (source === 'step') timer = setTimeout(() => finishPosture(), 150)
  }
  function adjustHeight(value: number, relative = true) {
    if (cam.pitch < 90) return adjustPosture('elevation', value, relative, 'now')
  }
  watch(() => over.selected.join(','), () => { if (pending) finishPosture(postureDrag.value) }, { flush: 'sync' })
  function resetPosture() {
    sent.length = 0
    finishPosture(true)
  }
  function wheel(e: WheelEvent) {
    if (postureDrag.value) return
    if (e.ctrlKey && postureTools.value && !gesture && !pointers.size) {
      if (e.deltaY) adjustPosture(e.altKey ? 'tilt' : 'rotation', Math.sign(e.deltaY) * (e.altKey || e.shiftKey ? 5 : 15))
    } else zoom(Math.exp(-e.deltaY * 0.0015), { x: e.clientX, y: e.clientY })
  }
  const overlaps = ref<string[]>([])
  let cycled = ''
  function clearStack() {
    cycled = ''
    overlaps.value = []
  }
  watch([tool, () => cam.yaw, () => cam.pitch], clearStack)
  function cyclePiece() {
    const ids = overlaps.value.filter(id => displayed.value.some(p => p.t.id === id))
    if (ids.length < 2) return
    cycled = ids[(ids.indexOf(over.selected[0]) + 1) % ids.length]
    over.selected = [cycled]
    over.hover = cycled
    menu.value = undefined
  }
  function tokenHit(p: Point, record = false, bodyOnly = false, touch = false): TokenHit | undefined {
    const list = displayed.value
    const hits: TokenHit[] = []
    const preferred = plane.value.rise && over.selected.length === 1 && over.selected[0] === cycled ? cycled : ''
    for (let i = list.length - 1; i >= 0; i--) {
      const pose = list[i], { t, body, foot, ground, height } = pose
      const dx = p.x - body.x, dy = p.y - body.y
      const { radius, barTop, barWidth, row, markY, labelY } = pieceLayout(t, grid.value, cam.z, state.value!.scene.battle.current === t.id, pose)
      const aspect = t.aspect || 1
      const local = bodyOffset(p, pose)
      const bodyHit = t.standee && plane.value.rise
        ? Math.abs(local.x) <= radius + 2 && Math.abs(local.y) <= height + 2
        : Math.hypot(local.x / Math.min(1,aspect), local.y * Math.max(1,aspect)) <= radius + 2
      const baseHit = plane.value.rise && (Math.hypot(dx, (p.y - foot.y) / plane.value.squash) <= radius + 2 ||
        (ground !== foot && Math.hypot(dx, (p.y - ground.y) / plane.value.squash) <= pose.shadow + 2))
      const bar = Math.floor((dy - barTop) / row)
      if (bodyHit || baseHit) hits.push({ t })
      else if (!bodyOnly && over.hud !== t.id) {
        if (Math.abs(dx) <= barWidth / 2 && bar >= 0 && bar < t.bars.length) hits.push({ t, bar })
        else if (Math.abs(dx) <= Math.max(32, radius)) {
          if (t.label && t.label !== t.name && Math.abs(dy - labelY) < 11) hits.push({ t, field: 'label' })
          else if (t.mark && Math.abs(dy - markY) < 11) hits.push({ t, field: 'mark' })
        }
      }
      if (hits.length && (!plane.value.rise || (!record && (!preferred || t.id === preferred)))) break
    }
    // Expand a small touch target only if no adjacent token was hit directly.
    if (touch && !hits.length && plane.value.rise) {
      let best = 18, nearest: Piece | undefined
      for (let i = list.length - 1; i >= 0; i--) {
        const pose = list[i]
        const d = Math.min(distance(p, pose.center), distance(p, pose.foot))
        if (d < best) {
          best = d
          nearest = pose.t
        }
      }
      if (nearest) hits.push({ t: nearest })
    }
    const hit = preferred && hits.find(h => h.t.id === preferred)
    if (record) {
      if (!hit) cycled = ''
      overlaps.value = hits.map(h => h.t.id)
    }
    return hit || hits[0]
  }
  function rulerTarget(e: PointerEvent, client: Point) {
    if (!over.spatial || !ruler.snap || e.ctrlKey || e.metaKey) return
    const t = tokenHit(client, false, true, e.pointerType === 'touch')?.t
    if (t) return { x: t.x, y: t.y, elevation: t.elevation || 0 }
  }
  function rulerEnd(e: PointerEvent, client: Point, p: Point) {
    if (!over.measure.length) return
    over.measure[over.measure.length - 1] = rulerTarget(e, client) || { ...p, elevation: ruler.end }
  }
  function markPointer(m: Mark, client: Point) {
    return world({ x: client.x, y: client.y - volumeOffset(m, plane.value, grid.value.size * cam.z) })
  }
  function handleAt(p: Point, touch = false) {
    if (!over.handles) return
    const pose = displayed.value.find(v => v.t.id === over.selected[0])
    if (!pose) return
    const { corner } = pieceLayout(pose.t, grid.value, cam.z, false, pose)
    const tolerance = touch ? Math.min(15, corner * .56) : 8
    return corners.find(a => Math.abs(p.x - pose.center.x - a.x * corner) <= tolerance &&
      Math.abs(p.y - pose.center.y - a.y * corner) <= tolerance)
  }
  function drawingAt(p: Point, labelsOnly = false) {
    return [...marks.value].reverse().find(m => m.id && !m.id.startsWith('~') &&
      (labelsOnly ? isText(m) : !privileged(m)) && hitDrawing(m, p, cam.z, plane.value, grid.value))
  }
  let serial = 0
  const writes = new Map<string, Promise<boolean>>()
  function commitMark(mark: Mark, select = false) {
    // Keep the latest local pose through the authoritative read. Only writes to the same mark wait.
    const id = mark.id || `~${++serial}`
    const pending = over.pending
    const next = { ...mark, id, version: mark.version + 1 }
    pending.push(next)
    if (select) over.selectedMark = id
    const previous = writes.get(id)
    async function save() {
      try {
        if (previous && !await previous) return false
        if (over.pending !== pending) return false
        const result = await call({ op: 'draw', mark, id: mark.id || undefined, version: mark.version })
        if (over.pending !== pending) return false
        const index = pending.indexOf(next)
        if (index >= 0) pending[index].id = result.id
        if (over.selectedMark === id) over.selectedMark = result.id
        await api.refresh()
        return true
      } catch (err) {
        if (over.selectedMark === id && !mark.id) over.selectedMark = undefined
        tell(err)
        await api.refresh()
        return false
      } finally {
        const index = pending.indexOf(next)
        if (index >= 0) pending.splice(index, 1)
      }
    }
    const task = save()
    writes.set(id, task)
    void task.then(() => {
      if (writes.get(id) === task) writes.delete(id)
    })
  }
  function finishText(cancelled = false) {
    const m = over.editing
    if (!m) return
    over.editing = undefined
    if (cancelled || !m.text.trim()) return
    if (!m.id || JSON.stringify(m) !== JSON.stringify(selectedMark.value)) commitMark(m, true)
  }
  // A template caption being typed. Saved before any canvas press can deselect its template.
  let caption: { mark: Mark; text: string } | undefined
  function editCaption(text: string) {
    const m = selectedMark.value
    if (m?.template) caption = { mark: caption?.mark.id === m.id ? caption.mark : m, text }
    else ink.caption = text
  }
  function finishCaption() {
    const c = caption
    caption = undefined
    const text = c?.text.trim().slice(0, 32)
    if (c && text !== c.mark.text) commitMark({ ...c.mark, text: text! })
  }
  function changeStyle(patch: Partial<Mark>, preview = false) {
    if (over.editing) Object.assign(over.editing, patch)
    else if (selectedMark.value) {
      const m = { ...selectedMark.value, ...patch }
      over.style = preview ? m : undefined
      if (!preview) commitMark(m)
    } else if (tool.value === 'cone' && patch.fill !== undefined) ink.templateFill = patch.fill
    else Object.assign(ink, patch)
  }
  async function deleteMark() {
    const m = selectedMark.value
    if (!m) return
    over.editing = over.style = over.selectedMark = undefined
    if (!m.id || m.id.startsWith('~')) return
    const saving = writes.get(m.id)
    if (saving && !await saving) return
    await update({ op: 'draw', id: m.id, version: m.version, remove: true })
  }
  function quick(client: Point, hit: TokenHit, single = false) {
    if (single || !over.selected.includes(hit.t.id)) over.selected = [hit.t.id]
    over.selectedMark = undefined
    panel.value = ''
    menu.value = { ...client, bar: hit.bar, field: hit.field, tokens: selected.value }
  }
  function dbl(e: MouseEvent) {
    if (!state.value?.canEdit || state.value.preview) return
    if (poly.length) return finish()
    if (mode.value === 'select') {
      const client = { x: e.clientX, y: e.clientY }
      if (doorAt(state.value, over.layer || 'play', client, cam, over.live)) return
      const hit = tokenHit(client)
      if (hit) return quick(client, hit, true)
    }
  }
  function context(e: PointerEvent | MouseEvent) {
    if (!state.value?.canEdit || state.value.preview) return
    if (tool.value === 'terrain') return paintTerrain(world({ x: e.clientX, y: e.clientY }), true)
    if (mode.value === 'measure') {
      over.measure = []
      return
    }
    if (poly.length) {
      finish()
      return
    }
    if (over.layer !== 'play') return
    const client = { x: e.clientX, y: e.clientY }
    const hit = tokenHit(client)
    if (hit) quick(client, hit)
  }
  function makeMark(p: Point): Mark {
    const kind = mode.value === 'wallPath' ? 'wall' : mode.value
    const wall = walls.includes(kind)
    return {
      id: '',
      kind,
      points: [p, p],
      color: ink.color,
      width: kind.endsWith('Brush') ? ink.brush : ink.width,
      opacity: wall ? 1 : ink.opacity,
      blend: !wall && ink.blend,
      fill: tool.value === 'cone' ? ink.templateFill : ink.fill,
      dash: wall ? wallDash.value : ink.dash,
      text: tool.value === 'cone' ? ink.caption.trim().slice(0, 32) : '',
      ...(kind === 'text' || kind === 'note' ? { fontSize: ink.fontSize } : {}),
      template: tool.value === 'cone',
      ...(tool.value === 'cone' ? {
        volume: ink.volume, elevation: ink.elevation,
        ...(['ring', 'rect', 'beam'].includes(kind) ? { thickness: ink.thickness } : {}),
      } : {}),
      open: false,
      version: 0,
    }
  }
  function finish() {
    if (mode.value === 'wallPath' && poly.length > 1) {
      if (poly.length - 1 > wallCapacity(state.value!.scene.marks))
        return tell('场景对象过多，请回退部分墙段')
      const items = poly.slice(1).map((p, i) => ({ kind: 'wall', open: false, dash: wallDash.value, points: [poly[i], p] }))
      void update({ op: 'walls', replace: false, items })
    } else if (poly.length > 2 && over.draft) commitMark({ ...over.draft, points: poly })
    poly = []
    over.draft = undefined
  }
  function release(g: any) {
    if (g.chaseFrame) cancelAnimationFrame(g.chaseFrame)
    g.cancelled = true
    clearTimeout(g.timer)
    api.cancelDrag()
    void g.lock?.then((ok: boolean) => ok && unlock(g))
  }
  function unlock(g: any) {
    if (g.generation === generation)
      return call({ op: 'release', board: g.board, items: g.items, gesture: g.id }).catch(() => {})
  }
  async function acquire(g: any) {
    try {
      if (g.before.length && !(await Promise.all(g.before)).every(Boolean)) {
        if (gesture === g) cancel()
        return false
      }
      if (g.generation !== generation || g.cancelled) return false
      await call({ op: 'lock', board: g.board, items: g.items, gesture: g.id })
      g.ready = true
      if (gesture === g) sendDrag(g)
      return true
    } catch (err) {
      if (g.generation === generation) {
        if (gesture === g) cancel()
        tell(err)
      }
      return false
    }
  }
  function sendDrag(g: any) {
    if (gesture !== g || !g.ready || !g.frame) return
    clearTimeout(g.timer)
    const wait = (g.sent ?? -Infinity) + 50 - performance.now()
    if (wait > 0) {
      g.timer = window.setTimeout(() => sendDrag(g), wait)
      return
    }
    g.sent = performance.now()
    g.lastFrame = g.frame
    api.send(g.frame)
    g.timer = window.setTimeout(() => sendDrag(g), 500)
  }
  function down(e: PointerEvent) {
    if (!state.value || postureDrag.value) return
    if (pending) finishPosture()
    finishTurn()
    alt = e.altKey
    const editing = !!over.editing
    finishCaption()
    finishText()
    cancelAnimationFrame(animation)
    const client = { x: e.clientX, y: e.clientY }
    const touch = e.pointerType === 'touch'
    pointers.set(e.pointerId, client)
    canvas.value!.setPointerCapture(e.pointerId)
    if (pointers.size > 1) {
      if (pointers.size === 2) {
        cancelTouch()
        if (touch) pinchStart = pinch()
      } else if (pinchStart) pinchStart.span = 0
      return
    }
    if (touch) beginTouch()
    const p = position(e)
    const start = { p, client, cam: { ...cam }, kind: mode.value }
    // Let a second finger turn a pending tap into navigation without a write.
    const tap = (action: () => void) => {
      if (touch) gesture = { ...start, kind: 'tap', action }
      else action()
    }
    if (e.button === 2) {
      menu.value = undefined
      gesture = { ...start, kind: 'pan', right: true }
      return
    }
    // The HUD stays open while its token is resized from a corner.
    const resizing = menu.value && !menu.value.form && mode.value === 'select' && handleAt(client, touch)
    if ((menu.value || panel.value) && !resizing) {
      panel.value = ''
      menu.value = undefined
      return
    }
    if (space || e.button === 1 || mode.value === 'pan' || mode.value === 'repair' || state.value.preview || !state.value.canEdit) {
      gesture = { ...start, kind: 'pan' }
      return
    }
    const active = selectedMark.value
    const point = world(client)
    const handle = active ? markHandle(active, client, cam.z, plane.value, grid.value, touch, state.value.scene.terrain) : -1
    function pick(m: Mark, handle = -1) {
      over.selected = []
      over.selectedMark = m.id
      gesture = { ...start, p: markPointer(m, client), kind: 'moveMark', mark: m, handle }
      over.draft = copy(m)
    }
    if (active && handle >= 0) return pick(active, handle)
    if (editing) return
    // The corners around a rotated board are scenery, not an extension of its edge cells.
    const outside = (plane.value.rise || tool.value === 'terrain') && (p.x !== point.x || p.y !== point.y)
    if (mode.value === 'measure') {
      const target = rulerTarget(e, client)
      if (!outside || target) {
        const q = target || { ...p, elevation: ruler.start }
        if (!over.measure.length || !(e.shiftKey || ruler.append)) over.measure = [q]
        over.measure.push({ ...q })
        gesture = start
        return
      }
    }
    if (outside && mode.value !== 'select') {
      gesture = { ...start, kind: 'pan' }
      return
    }
    if (tool.value === 'terrain') return paintTerrain(p)
    if (tool.value === 'brush' && !poly.length && !['erase', 'moveMark'].includes(mode.value)) {
      const hit = drawingAt(point, true)
      if (hit) return pick(hit)
      over.selectedMark = undefined
    }
    if (tool.value === 'cone' && mode.value !== 'moveMark') over.selectedMark = undefined
    const add = additive.value || e.shiftKey || e.metaKey || e.ctrlKey
    if (mode.value === 'selectLayer') {
      const { hit, handle } = layerTarget(point, touch)
      if (!hit) {
        gesture = { ...start, kind: touch && !boxMode.value ? 'pan' : 'box', layer: true, add }
      } else if (add) {
        over.layerIds = over.layerIds.includes(hit.id)
          ? over.layerIds.filter(id => id !== hit.id) : [...over.layerIds, hit.id]
      } else {
        if (!over.layerIds.includes(hit.id)) over.layerIds = [hit.id]
        const joint = handle >= 0 && hit.kind !== 'light' && linkEnds.value ? hit.points[handle] : undefined
        const linked = joint && joinedWalls(layerMarks.value, joint)
        gesture = { ...start, kind: 'layerMove', handle, hit, marks: layerSelection.value, joint, linked }
      }
      return
    }
    if (mode.value === 'select') {
      const corner = handleAt(client, touch)
      if (!corner) {
        const door = doorAt(state.value, over.layer || 'play', client, cam, over.live)
        if (door) {
          over.selectedMark = undefined
          tap(() => void update({ op: 'toggleDoor', id: door.id, version: door.version }))
          return
        }
      }
      const hit = tokenHit(client, true, false, touch)
      const t = corner ? selected.value[0] : hit?.t
      over.selectedMark = undefined
      if (t) {
        if (add) {
          over.selected = over.selected.includes(t.id)
            ? over.selected.filter((id) => id !== t.id)
            : [...over.selected, t.id]
          return
        }
        if (!over.selected.includes(t.id)) over.selected = [t.id]
        if (!corner && hit?.bar !== undefined && e.pointerType !== 'touch') {
          gesture = { ...start, kind: 'bar', hit }
          return
        }
        if (touch && !corner)
          long = window.setTimeout(() => {
            cancel()
            if (hit) quick(client, hit)
          }, 480)
        if (!gm.value && selected.value.some((t) => t.locked)) return
        const items = selected.value.map(({ id, x, y, version }) => ({ id, x, y, version }))
        const paths = items.map(({ x, y }) => [{ x, y }])
        gesture = { ...start, p: point, ground: surface(t), origin: t, items, paths, freeMove: false, corner, tokenId: t.id, size: t.size, kind: 'token',
          id: `${performance.now()}:${e.pointerId}`, board: state.value.board.id, generation,
          before: [...new Set(items.map(t => commits.get(t.id)).filter(Boolean))] }
      } else {
        if (outside && !boxMode.value && !add) {
          gesture = { ...start, kind: 'pan', tokens: true }
          return
        }
        const m = !add && !boxMode.value && drawingAt(world(client))
        if (m) return pick(m)
        gesture = { ...start, kind: touch && !boxMode.value ? 'pan' : 'box', add, tokens: true }
      }
      return
    }
    if (tool.value === 'ping') {
      if (mode.value === 'ping') return tap(() => signal('ping', p))
      trail = [p]
      signal(mode.value, p)
      gesture = start
      return
    }
    if (tool.value === 'grid') {
      gesture = { ...start, grid: copy(grid.value) }
      return
    }
    if (['erase', 'toggle', 'moveMark'].includes(mode.value)) {
      over.selected = []
      over.selectedMark = undefined
      const m = tool.value === 'brush' || tool.value === 'cone' ? drawingAt(p) : [...state.value.scene.marks]
        .reverse()
        .find(
          (m) =>
            (tool.value === 'wall'
              ? walls.includes(m.kind)
              : tool.value === 'fog'
                ? fogs.includes(m.kind)
                : tool.value === 'light'
                  ? m.kind === 'light'
                  : !privileged(m)) && hits(m, p, 9 / cam.z),
        )
      if (!m) return
      if (mode.value === 'moveMark') return pick(m)
      tap(() => void update({
        op: 'draw',
        id: m.id,
        version: m.version,
        remove: mode.value === 'erase',
        mark: { ...m, open: !m.open },
      }))
      return
    }
    if (['text', 'note'].includes(mode.value)) {
      gesture = { ...start, kind: 'addText', mark: makeMark(p) }
      return
    }
    if (['polygon', 'fogPoly', 'revealPoly', 'wallPath'].includes(mode.value)) {
      const wall = mode.value === 'wallPath'
      if (wall && poly.length && distance(poly[poly.length - 1], p) < 2 / cam.z) return
      if (wall && poly.length > wallCapacity(state.value.scene.marks)) return tell('墙段已达上限')
      if (poly.length > 2 && distance(plane.value.project(poly[0]), client) < (touch ? 16 : 10)) {
        return tap(() => {
          if (wall) poly.push(poly[0])
          finish()
        })
      }
      return tap(() => {
        poly.push(p)
        over.draft = { ...makeMark(p), points: [...poly, p] }
      })
    }
    gesture = start
    over.draft = makeMark(tool.value === 'cone' ? templatePoint(p, e) : p)
  }
  function previewLayer(g: NonNullable<typeof gesture>, p: Point) {
    const change: LayerChange = g.handle < 0
      ? { move: groupDelta(g.marks, { x: p.x - g.p.x, y: p.y - g.p.y }, state.value!.board) }
      : g.hit.kind === 'light'
        ? { radius: Math.max(0.01, distance(g.hit.points[0], p)) }
        : g.joint && !alt ? { joint: g.joint, point: p } : { endpoint: g.handle, point: p }
    g.change = change
    g.targetsForEdit = 'joint' in change ? g.linked : g.marks
    over.layerDraft = g.targetsForEdit.map((m: Mark) => ({ ...m, points: transformedPoints(m, change) }))
  }
  function setAlt(pressed: boolean) {
    alt = pressed
    if (gesture?.joint && gesture.change) previewLayer(gesture, gesture.change.point)
  }
  function move(e: PointerEvent) {
    if (!state.value) return
    alt = e.altKey
    const client = { x: e.clientX, y: e.clientY }
    if (pointers.size > 1) {
      if (!pointers.has(e.pointerId)) return
      const before = pinch()
      pointers.set(e.pointerId, client)
      const after = pinch()
      if (after.span < 42 && pinchStart) pinchStart.span = 0
      if (before.span > 0 && after.span > 0) {
        const anchor = flat(before.center)
        cam.z = clamp(cam.z * after.span / before.span, 0.01, 10)
        Object.assign(cam, anchorAt(cam, anchor, after.center))
      }
      return
    }
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, client)
    const g = gesture, raw = world(client), p = bounded(raw)
    if (tool.value === 'terrain' && gm.value && (!g || g.kind === 'paintTerrain')) {
      const i = raw.x === p.x && raw.y === p.y ? cellAt(terrain.value, p) : -1
      over.terrainHover = i
      if (g) over.terrain = g.run(i) ?? over.terrain
      return
    }
    if (!g) {
      const wp = raw
      const handle = handleAt(client)
      const m = selectedMark.value
      const index = m ? markHandle(m, client, cam.z, plane.value, grid.value, false, state.value.scene.terrain) : -1
      const corner = handle || corners[index]
      const door =
        mode.value === 'select' && state.value.canEdit && !state.value.preview && !corner
          ? doorAt(state.value, over.layer || 'play', client, cam, over.live)
          : undefined
      over.hoverDoor = door?.id
      canvas.value!.style.cursor =
        mode.value === 'selectLayer' ? (layerTarget(wp, false).hit ? 'grab' : 'default') :
        index === 4
          ? 'grab'
          : corner
            ? corner.x === corner.y
              ? 'nwse-resize'
              : 'nesw-resize'
            : door
              ? 'pointer'
              : ''
      over.hover = !door && over.layer === 'play' && mode.value === 'select' ? tokenHit(client)?.t.id || '' : ''
      if (poly.length && over.draft) over.draft.points = [...poly, p]
      if (over.cursors && (!gm.value || !state.value.mask) &&
          (!plane.value.rise || (p.x === wp.x && p.y === wp.y))) signal('cursor', p)
      return
    }
    if (distance(client, g.client) > (e.pointerType === 'touch' ? 7 : 4)) {
      clearTimeout(long)
      g.moved = true
    }
    if (g.kind === 'tap') {
      if (g.moved) gesture = { ...g, kind: 'pan' }
      return
    }
    if (g.kind === 'pan') {
      if (g.right && !g.moved) return
      cam.x = g.cam.x + client.x - g.client.x
      cam.y = g.cam.y + client.y - g.client.y
      return
    }
    const pointer = g.kind === 'token' ? raw : p
    const dx = pointer.x - g.p.x,
      dy = pointer.y - g.p.y
    if (g.kind === 'layerMove') {
      if (g.moved) previewLayer(g, p)
      return
    }
    if (g.kind === 'moveMark' && over.draft) {
      if (g.moved) over.draft = transformMark(g.mark, g.p, markPointer(g.mark, client), g.handle, state.value.board, e.shiftKey)
      return
    }
    if (g.kind === 'box' || g.kind === 'calibrate') {
      over.box = g.tokens ? [g.client, client] : [g.p, p]
      over.screenBox = !!g.tokens
      return
    }
    if (g.kind === 'grid') {
      over.grid = { ...g.grid, x: g.grid.x + dx, y: g.grid.y + dy }
      return
    }
    if (g.kind === 'measure') {
      rulerEnd(e, client, p)
      return
    }
    if (tool.value === 'ping') {
      if (g.kind !== 'ping') {
        trail.push(p)
        signal(g.kind, p, g.kind === 'sketch' ? trail : undefined)
      }
      return
    }
    if (g.kind === 'token' && g.moved) {
      g.lock ??= acquire(g)
      const ref = g.items[0]
      const bypass = gm.value && alt
      if (g.corner) {
        const { x, y } = g.corner
        const unit = grid.value.size * 0.92
        const delta = ((client.x - g.client.x) * x + (client.y - g.client.y) * y) / (2 * cam.z * unit)
        const free = clamp(g.size + delta, 0.25, 20)
        const size = e.shiftKey ? clamp(Math.round(free * 2) / 2, 0.5, 20) : +free.toFixed(2)
        const shift = (size - g.size) * unit * cam.z / 2
        const foot = surface(ref)
        const lift = plane.value.rise * (1.09 + (selected.value[0]?.standee ? 0.48 * plane.value.rise : 0))
        const raw = bounded(world({ x: foot.x + x * shift, y: foot.y + (y + lift) * shift }))
        const colliders = bypass ? [] : activeColliders()
        const from = over.drag[ref.id] || ref
        const pos = colliders.length ? resolveMove(from, raw, colliders, state.value.board, false).point : raw
        appendWaypoint(g.paths[0], pos, colliders, bypass)
        over.drag[ref.id] = { x: pos.x, y: pos.y, size }
        previewMove(g, [{ id: ref.id, ...over.drag[ref.id] }], bypass)
      } else {
        const next = state.value.scene.terrain?.data && plane.value.rise
          ? world({ x: g.ground.x + client.x - g.client.x, y: g.ground.y + client.y - g.client.y }) : undefined
        const target = next ? { x: ref.x + next.x - g.origin.x, y: ref.y + next.y - g.origin.y } :
          { x: ref.x + dx, y: ref.y + dy }
        g.freeMove = e.ctrlKey || e.metaKey
        g.anchor = g.freeMove ? target : snap(target, grid.value)
        g.bypass = bypass
        if (!chaseSpeed.value) advance(g, Infinity)
        else if (!g.chaseFrame) {
          g.lastStep = performance.now()
          g.chaseFrame = requestAnimationFrame(now => chase(g, now))
        }
      }
      return
    }
    if (over.draft) {
      const pts = over.draft.points
      if (['brush', 'paint', 'fogBrush', 'revealBrush'].includes(g.kind)) {
        const last = pts[pts.length - 1]
        if (distance(plane.value.project(p), plane.value.project(last)) > 3 && pts.length < 512) pts.push(p)
      } else pts[1] = over.draft.template ? templatePoint(p, e, over.draft) : p
      if (!privileged(over.draft) && performance.now() - lastSignal > 100) signal('sketch', p, pts, false)
    }
  }
  function previewMove(g: any, items: (Point & { id: string; size?: number })[], bypass: boolean) {
    if (g.lastFrame && !!g.lastFrame.bypassWalls === bypass && items.every((p, i) => {
      const last = g.lastFrame.items[i]
      return p.x === last.x && p.y === last.y && p.size === last.size
    })) {
      g.frame = g.lastFrame
      return
    }
    g.frame = { op: 'drag', items, gesture: g.id, ...(bypass ? { bypassWalls: true } : {}) }
    sendDrag(g)
  }
  function chase(g: any, now: number) {
    g.chaseFrame = 0
    if (gesture !== g || !state.value) return
    const step = Math.max(0, now - g.lastStep) / 1000 * grid.value.size * chaseSpeed.value
    g.lastStep = now
    if (advance(g, chaseSpeed.value ? step : Infinity)) {
      redraw()
      g.chaseFrame = requestAnimationFrame(t => chase(g, t))
    }
  }
  function advance(g: any, step: number, final = false) {
    const { anchor, bypass } = g
    const ref = g.items[0]
    const colliders = bypass ? [] : activeColliders()
    let moving = false
    over.blocked = false
    const items = g.items.map((t: Piece, i: number) => {
      const to = bounded({ x: t.x + anchor.x - ref.x, y: t.y + anchor.y - ref.y })
      const from = over.drag[t.id] || t
      const d = distance(from, to)
      const target = d <= step ? to : {
        x: from.x + (to.x - from.x) * step / d, y: from.y + (to.y - from.y) * step / d,
      }
      const res = resolveMove(from, target, colliders, state.value!.board, true)
      if (res.blocked) over.blocked = true
      if (d > step && (!res.blocked || distance(from, res.point) > 0.01)) moving = true
      for (const point of res.steps) appendWaypoint(g.paths[i], point, colliders, bypass)
      over.drag[t.id] = { x: res.point.x, y: res.point.y }
      return { id: t.id, ...over.drag[t.id] }
    })
    over.destination = moving || over.blocked ? bounded(anchor) : undefined
    if (!final) previewMove(g, items, bypass)
    return moving
  }
  function commitMove(g: any) {
    clearStack()
    // Resolve the remaining segment immediately, without waiting for animation or the lease.
    if (g.chaseFrame) {
      cancelAnimationFrame(g.chaseFrame)
      advance(g, Infinity, true)
    }
    clearTimeout(g.timer)
    gesture = null
    over.destination = undefined
    over.blocked = false
    api.cancelDrag()
    const colliders = gm.value && alt ? [] : activeColliders()
    const items = g.items.map((t: Piece, i: number) => {
      const raw = over.drag[t.id]
      let patch = { x: raw.x, y: raw.y, ...(raw.size !== undefined ? { size: raw.size } : {}) }
      if (raw && !g.corner && colliders.length && grid.value.snap && !g.freeMove) {
        const snapped = bounded(snap(raw, grid.value))
        const gap = distance(raw, snapped)
        if ((gap > 0.5 || (gap > 0 && gap < 1e-7)) && !pathBlocked(raw, snapped, colliders)) {
          patch = snapped
          appendWaypoint(g.paths[i], snapped, colliders)
        }
      }
      const route: Waypoint[] = g.paths[i]
      const path = route.slice(1, -1).map(({ x, y }) => ({ x, y }))
      const bypassSegments = route.slice(1).flatMap((p, index) => p.bypass ? [index] : [])
      return { id: t.id, version: t.version, patch, ...(path.length ? { path } : {}),
        ...(bypassSegments.length ? { bypassSegments } : {}) }
    })
    // Only overlapping gestures depend on each other. Never clear a newer prediction.
    const done = (async () => {
      if (!await g.lock || g.generation !== generation) return false
      const res = await update({ op: 'batch', board: g.board, items, gesture: g.id })
      if (!res) await unlock(g)
      return !!res && g.generation === generation
    })().finally(() => {
      for (const { id } of items) if (commits.get(id) === done) {
        commits.delete(id)
        delete over.committing[id]
      }
    })
    for (const { id, version, patch } of items) {
      commits.set(id, done)
      over.committing[id] = { ...over.committing[id], ...patch, version: version + 1 }
    }
    over.drag = {}
  }
  async function up(e: PointerEvent) {
    if (!pointers.has(e.pointerId)) return
    const pair = pinchStart && pointers.size === 2 ? pinch() : undefined
    pointers.delete(e.pointerId)
    clearTimeout(long)
    restoreTouch = undefined
    if (pair && pinchStart) {
      const delta = pair.angle - pinchStart.angle
      const angle = Math.atan2(Math.sin(delta), Math.cos(delta))
      const twist = pinchStart.span >= 42 && Math.abs(angle) > Math.PI * .28 && !flatTool.value && view.mode !== 'top'
      pinchStart = undefined
      // Continue panning with the remaining finger without starting a new stroke.
      const client = pointers.values().next().value
      if (client) gesture = { client, cam: { ...cam }, kind: 'pan', moved: true,
        twist: twist ? Math.sign(angle) : 0, anchor: pair.center }
      return
    }
    const g = gesture
    if (!g || !state.value) return
    if (g.kind === 'token' && g.moved) {
      commitMove(g)
      return
    }
    gesture = null
    if (g.kind === 'paintTerrain') {
      const point = world({ x: e.clientX, y: e.clientY })
      const next = g.run(cellAt(g.initial, point)) ?? over.terrain
      if (next && next.data !== (g.initial.data || encodeHeights(heights(g.initial)))) publishTerrain(next)
      else over.terrain = terrainBusy.value ? g.initial : undefined
      return
    }
    if (g.kind === 'tap') {
      if (!g.moved) g.action()
      return
    }
    if (g.kind === 'pan') {
      if (g.twist) setView({ turn: (view.turn + g.twist + 4) % 4 }, false, {
        x: g.anchor.x + cam.x - g.cam.x, y: g.anchor.y + cam.y - g.cam.y,
      })
      if (g.right && !g.moved) context(e)
      if (!g.moved && !g.add && g.layer) over.layerIds = []
      if (!g.moved && !g.add && g.tokens) over.selected = []
      return
    }
    const p = position(e)
    if (g.kind === 'measure') {
      if (g.moved) rulerEnd(e, { x: e.clientX, y: e.clientY }, p)
      return
    }
    if (g.kind === 'addText') {
      over.editing = g.mark
    } else if (g.kind === 'bar') {
      if (!g.moved) quick(g.client, g.hit, true)
    } else if (g.kind === 'token') {
      release(g)
      if (!g.corner) over.selected = [g.tokenId]
    } else if (g.kind === 'layerMove') {
      if (!g.moved) over.layerIds = [g.hit.id]
      else if (g.change) {
        const preview = over.layerDraft
        await batchMarks(g.change, g.targetsForEdit)
        if (preview === over.layerDraft) over.layerDraft = undefined
      }
      return
    } else if (g.kind === 'box') {
      const key: 'layerIds' | 'selected' = g.layer ? 'layerIds' : 'selected'
      const ids = new Set(g.add ? over[key] : [])
      if (g.moved && g.layer) {
        for (const m of layerMarks.value) {
          if (inSelectionBox(m, g.p, p)) ids.add(m.id)
        }
      } else if (g.moved) {
        const end = { x: e.clientX, y: e.clientY }
        for (const { t, body, foot, ground } of displayed.value)
          if (inside(body, g.client, end) || inside(foot, g.client, end) || inside(ground, g.client, end)) ids.add(t.id)
      }
      over[key] = [...ids]
    } else if (g.kind === 'calibrate') {
      over.grid = {
        ...grid.value,
        x: g.p.x,
        y: g.p.y,
        size: clamp(Math.max(Math.abs(p.x - g.p.x), Math.abs(p.y - g.p.y)), 8, 1024),
      }
    } else if (over.draft) {
      // Select a new area template so its caption can be typed right away.
      if (g.moved || g.kind.endsWith('Brush')) {
        const fresh = !g.mark && !!over.draft.template
        const [a, b] = over.draft.points
        if (!fresh || (over.draft.kind === 'rect' ? a.x !== b.x && a.y !== b.y : distance(a, b) > 0)) {
          commitMark(over.draft, fresh)
          // The caption now belongs to the selected template; the next one starts blank.
          if (fresh) ink.caption = ''
        }
      }
      else if (g.mark && g.handle < 0 && isText(g.mark)) over.editing = copy(g.mark)
      over.draft = undefined
    }
    over.box = undefined
  }
  function key(e: KeyboardEvent) {
    if (postureDrag.value) {
      if (e.key === 'Escape') finishPosture(true)
      return
    }
    if (mode.value === 'repair' && e.key === 'Escape') return choose('wall')
    if (e.key === 'Alt') setAlt(true)
    if (
      !state.value ||
      e.target instanceof HTMLInputElement ||
      e.target instanceof HTMLTextAreaElement ||
      e.target instanceof HTMLSelectElement
    )
      return
    if (mode.value === 'wallPath' && poly.length) {
      if (e.key === 'Escape') return cancel()
      if (e.key === 'Backspace' || e.key === 'Delete' || shortcuts.undo(e)) {
        e.preventDefault()
        poly.pop()
        if (!poly.length) cancel()
        else if (over.draft) over.draft.points = [...poly, ...over.draft.points.slice(-1)]
        return
      }
    }
    if (e.key === 'Escape') {
      if (terrainPreview.value) return resetTerrain()
      if (over.editing) return finishText(true)
      if (gesture) return cancel()
      if (over.layerIds.length) {
        over.layerIds = []
        return
      }
      choose('select')
      over.selected = []
      return
    }
    if (!gesture && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && !flatTool.value) {
      if (cam.pitch < 90 && postureTools.value && ['PageUp', 'PageDown', 'Home'].includes(e.key)) {
        e.preventDefault()
        const step = e.shiftKey ? 0.5 : 1
        void adjustHeight(e.key === 'Home' ? 0 : e.key === 'PageUp' ? step : -step, e.key !== 'Home')
        return
      }
      if (e.key.toLowerCase() === 'v') return setView({ mode: view.mode === 'top' ? lastRaised : 'top' })
      if (view.mode !== 'top' && (e.key === '[' || e.key === ']'))
        return setView({ turn: (view.turn + (e.key === ']' ? 1 : 3)) % 4 })
    }
    if (e.key === 'Enter' && poly.length) {
      finish()
      return
    }
    if (shortcuts.stageZoomIn(e)) return zoom(1.2)
    if (shortcuts.stageZoomOut(e)) return zoom(1 / 1.2)
    if (shortcuts.move(e)) {
      space = true
      e.preventDefault()
      return
    }
    if (state.value.preview || !state.value.canEdit) return
    if (mode.value === 'measure' && (e.key === 'Backspace' || shortcuts.undo(e))) {
      e.preventDefault()
      undoMeasure()
      return
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a' && ['select', 'selectLayer'].includes(mode.value)) {
      e.preventDefault()
      if (mode.value === 'selectLayer') over.layerIds = layerMarks.value.map(m => m.id)
      else {
        over.selectedMark = undefined
        over.selected = displayed.value.map(p => p.t.id)
      }
      return
    }
    if (shortcuts.undo(e) || shortcuts.redo(e)) {
      e.preventDefault()
      if (terrainPreview.value || gesture?.kind === 'paintTerrain' || terrainBusy.value) return
      void update({ op: shortcuts.undo(e) ? 'undo' : 'redo' })
      return
    }
    if (mode.value === 'selectLayer' && shortcuts.delete(e)) {
      e.preventDefault()
      if (!gesture && !e.repeat) void batchMarks({ remove: true })
      return
    }
    if (mode.value === 'selectLayer' && (shortcuts.copy(e) || shortcuts.paste(e))) return
    if (shortcuts.copy(e)) {
      clipboard = selected.value.map((t) => t.id)
      return
    }
    if (shortcuts.paste(e) && clipboard.length) {
      void batch(
        'copy',
        state.value.scene.pieces.filter((t) => clipboard.includes(t.id)),
      )
      return
    }
    if (shortcuts.delete(e) && (selectedMark.value || selected.value.length)) {
      e.preventDefault()
      if (selectedMark.value) deleteMark()
      else void batch('remove')
      return
    }
    if (over.grid && e.key.startsWith('Arrow')) {
      e.preventDefault()
      over.grid.x += Number(e.key === 'ArrowRight') - Number(e.key === 'ArrowLeft')
      over.grid.y += Number(e.key === 'ArrowDown') - Number(e.key === 'ArrowUp')
      return
    }
    if (tool.value === 'brush') {
      if (shortcuts.drawBlend(e)) {
        changeStyle({ blend: !(selectedMark.value || ink).blend })
        return
      }
      if (shortcuts.drawFill(e)) {
        changeStyle({ fill: !(selectedMark.value || ink).fill })
        return
      }
      for (const [k, m] of Object.entries({
        drawBrush: 'brush',
        drawPaint: 'paint',
        drawLine: 'line',
        drawRect: 'rect',
        drawCircle: 'circle',
        drawTriangle: 'triangle',
        drawPen: 'polygon',
        drawErase: 'erase',
      }))
        if (shortcuts[k](e)) return choose('brush', m)
    }
    for (const [k, m] of Object.entries({
      moveTool: 'pan',
      drawingTool: 'brush',
      fogTool: 'fog',
      spellTemplateTool: 'cone',
      measureTool: 'measure',
      pointerTool: 'ping',
      selectTool: 'select',
    }))
      if (shortcuts[k](e) && (m !== 'fog' || gm.value)) return choose(m)
    if (shortcuts.textTool(e) || shortcuts.noteTool(e))
      choose('brush', shortcuts.textTool(e) ? 'text' : 'note')
  }
  const keyUp = (e: KeyboardEvent) => {
    if (e.key === ' ') space = false
    if (e.key === 'Alt') setAlt(false)
  }
  const blur = () => {
    if (pending) finishPosture(postureDrag.value)
    space = false
    setAlt(false)
    if (pointers.size) {
      pointers.clear()
      cancelTouch()
    }
  }
  let previousSize: { board: string; mid: Point } | undefined
  const resize = () => {
    const mid = center(), board = state.value?.board
    if (!mid.x || !mid.y || !board) return
    const previous = previousSize
    previousSize = { board: board.id, mid }
    if (previous?.board === board.id) {
      finishTurn()
      cancelAnimationFrame(animation)
      if (Math.abs(cam.z - fitZoom(cam, board, previous.mid, state.value?.scene.terrain)) < .0001) fit()
      else Object.assign(cam, anchorAt(cam, flat(previous.mid), mid))
      redraw()
      return
    }
    fit()
    if (canvas.value && state.value && canvas.value.clientWidth < 560) {
      const t = state.value.scene.pieces[0]
      if (t) {
        cam.z = Math.max(cam.z, Math.min(0.63, canvas.value.clientWidth / 640))
        Object.assign(cam, anchorAt(cam, t, mid))
      }
    }
    redraw()
  }
  // Queue paint before the next camera animation callback, not one microtask after it.
  watch(cam, redraw, { flush: 'sync' })
  watch(over, redraw)
  watch(state, redraw)
  watch(live, (v) => {
    over.live = v
    const f = v.signals.find((s: any) => s.kind === 'focus')
    if (f && lastFocus !== f.nonce) {
      lastFocus = f.nonce
      focus(f, f.zoom)
    }
  })
  watch(state, (v) => {
    if (!v) {
      const el = canvas.value
      if (el) el.width = el.width
      return
    }
    const ids = new Set(v.scene.pieces.map((p) => p.id))
    if (overlaps.value.length) overlaps.value = overlaps.value.filter(id => ids.has(id))
    if (over.layerIds.length) {
      const available = new Set(layerMarks.value.map(m => m.id))
      over.layerIds = over.layerIds.filter(id => available.has(id))
    }
    over.selected = over.selected.filter((id) => ids.has(id))
    if (menu.value?.tokens.some(t => !ids.has(t.id))) menu.value = undefined
    if (draft.value && !ids.has(draft.value.id)) {
      draft.value = undefined
      panel.value = ''
    }
    if (over.selectedMark && !over.selectedMark.startsWith('~') && !v.scene.marks.some(m => m.id === over.selectedMark)
      && !over.pending.some(m => m.id === over.selectedMark)) {
      over.editing = over.style = over.selectedMark = undefined
      if (gesture?.kind === 'moveMark') cancel()
    }
  })
  watch(api.connected, connected => {
    if (!connected) {
      cancel()
      resetTerrain()
      publishing = undefined
      terrainBusy.value = false
      generation++
      resetPosture()
      commits.clear()
      over.committing = {}
    }
  })
  watch(
    [() => state.value?.board.id, () => state.value?.preview, () => state.value?.gm,
      () => state.value?.canEdit, () => state.value?.libraryManager],
    ([board], [previous]) => {
      steps.reset()
      cancel()
      resetTerrain()
      publishing = undefined
      terrainBusy.value = false
      over.terrainEdit = false
      generation++
      resetPosture()
      commits.clear()
      over.committing = {}
      cancelAnimationFrame(animation)
      over.selectedMark = undefined
      over.local = undefined
      draft.value = undefined
      over.editing = undefined
      over.pending = []
      writes.clear()
      panel.value = ''
      over.selected = []
      clearStack()
      over.layerIds = []
      additive.value = boxMode.value = false
      tool.value = mode.value = 'select'
      over.grid = undefined
      over.weather = undefined
      over.live = { moving: [], signals: [] }
      if (board !== previous) requestAnimationFrame(resize)
      else redraw()
    },
  )
  const observer = new ResizeObserver(resize)
  onMounted(() => {
    observer.observe(canvas.value!)
    window.addEventListener('keydown', key)
    window.addEventListener('keyup', keyUp)
    window.addEventListener('blur', blur)
  })
  onBeforeUnmount(() => {
    cancel()
    generation++
    resetPosture()
    observer.disconnect()
    window.removeEventListener('keydown', key)
    window.removeEventListener('keyup', keyUp)
    window.removeEventListener('blur', blur)
    cancelAnimationFrame(frame)
    cancelAnimationFrame(turnFrame)
    cancelAnimationFrame(animation)
    clearTimeout(localTimer)
    clearTimeout(long)
    clearTimeout(discardTimer)
  })
  return {
    gm,
    brush, terrain, terrainStyle, terrainPreview, terrainBusy, autoTerrain, resetTerrain,
    cam,
    view,
    displayed,
    activePose,
    postureTools, posturePieces, postureDrag, axis, pickAxis, adjustPosture, finishPosture, wheel,
    adjustHeight,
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
    deleteMark,
    selectedMark,
    zoom,
    fit,
    closeUp,
    focus,
    locate,
    signal,
    world,
    center,
    cancelPointer(e: PointerEvent) {
      if (!pointers.has(e.pointerId)) return
      pointers.clear()
      cancelTouch()
    },
  }
}
