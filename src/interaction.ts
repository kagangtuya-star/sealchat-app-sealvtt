import { computed, onBeforeUnmount, onMounted, reactive, ref, watch, type Ref } from 'vue'
import type { connection } from './connection'
import type { Numbering, Placement } from './deployment'
import { doorAt, effectiveMarks, hitDrawing, layerOf, pieceLayout, render, snap, type Overlay } from './render'
import { snapCorner } from './gridGeometry'
import { corners, markHandle, transformMark } from './markGeometry'
import { appendWaypoint, pathBlocked, resolveMove, wallColliders, type Waypoint } from './collision'
import { wallCapacity } from './geometry'
import { groupDelta, inLayer, inside, inSelectionBox, joinedWalls, layerHit, transformedPoints, type LayerChange } from './layerSelection'
import {
  clamp, defaultChaseSpeed, defaultWeather, distance, hits, isText, privileged, fogs, walls, type Collider, type Mark, type Piece, type Point,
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
  ['light', 'sun', '光照层 · 光源'],
  ['weather', 'cloud-rain', '天气'],
  ['grid', 'grid-3x3', '地图设置 · 网格与移动速度'],
]
export const choices: Record<string, string[][]> = {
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
  const cam = reactive({ x: 0, y: 0, z: 1 })
  const chaseSpeed = ref(defaultChaseSpeed)
  const over = reactive<Overlay>({
    layer: 'play',
    selected: [],
    layerIds: [],
    pending: [],
    drag: {},
    committing: {},
    measure: [],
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
  const world = (p: Point) => ({ x: (p.x - cam.x) / cam.z, y: (p.y - cam.y) / cam.z })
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
      frame = requestAnimationFrame(() => {
        frame = 0
        if (canvas.value && state.value) render(canvas.value, state.value, cam, over, redraw)
      })
  }
  function fit() {
    if (!state.value || !canvas.value) return
    const { width, height } = state.value.board,
      p = center()
    cam.z = Math.min((p.x * 2) / width, (p.y * 2) / height)
    cam.x = p.x - (width * cam.z) / 2
    cam.y = p.y - (height * cam.z) / 2
  }
  function zoom(factor: number, p = center()) {
    const a = world(p)
    cam.z = clamp(cam.z * factor, 0.01, 10)
    cam.x = p.x - a.x * cam.z
    cam.y = p.y - a.y * cam.z
  }
  function focus(p: Point, z = cam.z) {
    cancelAnimationFrame(animation)
    const from = { ...cam },
      t = performance.now(),
      mid = center()
    function animate(now: number) {
      const a = 1 - Math.pow(1 - clamp((now - t) / 220, 0, 1), 3)
      cam.x = from.x + (mid.x - p.x * z - from.x) * a
      cam.y = from.y + (mid.y - p.y * z - from.y) * a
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
      focus(p)
    }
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
      ...(gm.value ? { sight, angle, shareVision: t.shareVision, modifier, hidden, locked } : {}),
    })
    if (res) panel.value = ''
  }
  let gesture: any,
    space = false,
    alt = false,
    clipboard: string[] = [],
    pinch = 0,
    poly: Point[] = [],
    trail: Point[] = []
  const pointers = new Map<number, Point>()
  const commits = new Map<string, Promise<boolean>>()
  let generation = 0
  const collisionMap = computed((): Collider[] => {
    if (!state.value) return []
    return gm.value ? wallColliders(state.value.scene.marks) : state.value.scene.colliders || []
  })
  const activeColliders = () => collisionMap.value
  function cancel() {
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
      over.grid = name === 'grid' ? copy(state.value!.scene.grid) : undefined
      if (name === 'weather') resetWeather()
      else over.weather = undefined
    }
    tool.value = name
    mode.value = sub
    panel.value = ''
  }
  function tokenHit(p: Point): TokenHit | undefined {
    for (const piece of [...state.value!.scene.pieces].reverse().sort((a, b) => b.layer - a.layer)) {
      const t = predicted(piece)
      const dx = (p.x - t.x) * cam.z, dy = (p.y - t.y) * cam.z
      const { radius, barTop, barWidth, row, markY, labelY } = pieceLayout(t, grid.value, cam.z, state.value!.scene.battle.current === t.id)
      const aspect = t.aspect || 1
      if (Math.hypot(dx / Math.min(1,aspect), dy * Math.max(1,aspect)) <= radius + 2) return { t }
      const bar = Math.floor((dy - barTop) / row)
      if (Math.abs(dx) <= barWidth / 2 && bar >= 0 && bar < t.bars.length) return { t, bar }
      if (Math.abs(dx) <= Math.max(32, radius)) {
        if (t.label && t.label !== t.name && Math.abs(dy - labelY) < 11) return { t, field: 'label' }
        if (t.mark && Math.abs(dy - markY) < 11) return { t, field: 'mark' }
      }
    }
  }
  function handleAt(p: Point) {
    if (!over.handles) return
    const t = selected.value[0]
    if (!t) return
    const { corner } = pieceLayout(t, grid.value, cam.z)
    return corners.find(a => Math.abs((p.x - t.x) * cam.z - a.x * corner) <= 8 &&
      Math.abs((p.y - t.y) * cam.z - a.y * corner) <= 8)
  }
  function drawingAt(p: Point, labelsOnly = false) {
    return [...marks.value].reverse().find(m => m.id && !m.id.startsWith('~') &&
      (labelsOnly ? isText(m) : !privileged(m)) && hitDrawing(m, p, cam.z))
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
      const pt = world(client)
      if (doorAt(state.value, over.layer || 'play', pt, cam.z)) return
      const hit = tokenHit(pt)
      if (hit) return quick(client, hit, true)
    }
  }
  function context(e: PointerEvent | MouseEvent) {
    if (!state.value?.canEdit || state.value.preview) return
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
    const hit = tokenHit(world(client))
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
    if (!state.value) return
    alt = e.altKey
    const editing = !!over.editing
    finishCaption()
    finishText()
    cancelAnimationFrame(animation)
    const client = { x: e.clientX, y: e.clientY }
    pointers.set(e.pointerId, client)
    canvas.value!.setPointerCapture(e.pointerId)
    if (pointers.size > 1) {
      cancel()
      pinch = distance(...(Array.from(pointers.values()).slice(0, 2) as [Point, Point]))
      return
    }
    const p = position(e)
    const start = { p, client, cam: { ...cam }, kind: mode.value }
    if (e.button === 2) {
      menu.value = undefined
      gesture = { ...start, kind: 'pan', right: true }
      return
    }
    // The HUD stays open while its token is resized from a corner.
    const resizing = menu.value && !menu.value.form && mode.value === 'select' && handleAt(world(client))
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
    const handle = active ? markHandle(active, point, cam.z) : -1
    function pick(m: Mark, handle = -1) {
      over.selected = []
      over.selectedMark = m.id
      gesture = { ...start, p: point, kind: 'moveMark', mark: m, handle }
      over.draft = copy(m)
    }
    if (active && handle >= 0) return pick(active, handle)
    if (editing) return
    if (tool.value === 'brush' && !poly.length && !['erase', 'moveMark'].includes(mode.value)) {
      const hit = drawingAt(point, true)
      if (hit) return pick(hit)
      over.selectedMark = undefined
    }
    if (tool.value === 'cone' && mode.value !== 'moveMark') over.selectedMark = undefined
    const add = additive.value || e.shiftKey || e.metaKey || e.ctrlKey
    const touch = e.pointerType === 'touch'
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
      const corner = handleAt(world(client))
      if (!corner) {
        const door = doorAt(state.value, over.layer || 'play', world(client), cam.z)
        if (door) {
          over.selectedMark = undefined
          void update({ op: 'toggleDoor', id: door.id, version: door.version })
          return
        }
      }
      const hit = tokenHit(world(client))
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
        if (e.pointerType === 'touch')
          long = window.setTimeout(() => {
            cancel()
            context(e)
          }, 480)
        if (!gm.value && selected.value.some((t) => t.locked)) return
        const items = selected.value.map(({ id, x, y, version }) => ({ id, x, y, version }))
        const paths = items.map(({ x, y }) => [{ x, y }])
        gesture = { ...start, items, paths, freeMove: false, corner, tokenId: t.id, size: t.size, kind: 'token',
          id: `${performance.now()}:${e.pointerId}`, board: state.value.board.id, generation,
          before: [...new Set(items.map(t => commits.get(t.id)).filter(Boolean))] }
      } else {
        const m = !add && !boxMode.value && drawingAt(world(client))
        if (m) return pick(m)
        gesture = { ...start, kind: touch && !boxMode.value ? 'pan' : 'box', add, tokens: true }
      }
      return
    }
    if (mode.value === 'measure') {
      if (!e.shiftKey && over.measure.length > 1) over.measure = []
      over.measure.push(p)
      over.measure.push(p)
      gesture = start
      return
    }
    if (tool.value === 'ping') {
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
      void update({
        op: 'draw',
        id: m.id,
        version: m.version,
        remove: mode.value === 'erase',
        mark: { ...m, open: !m.open },
      })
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
      if (poly.length > 2 && distance(poly[0], p) < 10 / cam.z) {
        if (wall) poly.push(poly[0])
        finish()
        return
      }
      poly.push(p)
      over.draft = { ...makeMark(p), points: [...poly, p] }
      return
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
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, client)
    if (pointers.size > 1) {
      const [a, b] = pointers.values(),
        d = distance(a, b)
      if (pinch > 0) zoom(d / pinch, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
      pinch = d
      return
    }
    const g = gesture,
      p = position(e)
    if (!g) {
      const wp = world(client)
      const handle = handleAt(wp)
      const m = selectedMark.value
      const index = m ? markHandle(m, wp, cam.z) : -1
      const corner = handle || corners[index]
      const door =
        mode.value === 'select' && state.value.canEdit && !state.value.preview && !corner
          ? doorAt(state.value, over.layer || 'play', wp, cam.z)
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
      over.hover = !door && over.layer === 'play' && mode.value === 'select' ? tokenHit(wp)?.t.id || '' : ''
      if (poly.length && over.draft) over.draft.points = [...poly, p]
      if (over.cursors && (!gm.value || !state.value.mask)) signal('cursor', p)
      return
    }
    if (distance(client, g.client) > 4) {
      clearTimeout(long)
      g.moved = true
    }
    const dx = p.x - g.p.x,
      dy = p.y - g.p.y
    if (g.kind === 'layerMove') {
      if (g.moved) previewLayer(g, p)
      return
    }
    if (g.kind === 'moveMark' && over.draft) {
      if (g.moved) over.draft = transformMark(g.mark, g.p, world(client), g.handle, state.value.board, e.shiftKey)
      return
    }
    if (g.kind === 'pan') {
      if (g.right && !g.moved) return
      cam.x = g.cam.x + client.x - g.client.x
      cam.y = g.cam.y + client.y - g.client.y
      return
    }
    if (g.kind === 'box' || g.kind === 'calibrate') {
      over.box = [g.p, p]
      return
    }
    if (g.kind === 'grid') {
      over.grid = { ...g.grid, x: g.grid.x + dx, y: g.grid.y + dy }
      return
    }
    if (g.kind === 'measure') {
      over.measure[over.measure.length - 1] = p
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
        const shift = (size - g.size) * unit / 2
        const raw = bounded({ x: ref.x + x * shift, y: ref.y + y * shift })
        const colliders = bypass ? [] : activeColliders()
        const from = over.drag[ref.id] || ref
        const pos = colliders.length ? resolveMove(from, raw, colliders, state.value.board, false).point : raw
        appendWaypoint(g.paths[0], pos, colliders, bypass)
        over.drag[ref.id] = { x: pos.x, y: pos.y, size }
        previewMove(g, [{ id: ref.id, ...over.drag[ref.id] }], bypass)
      } else {
        const target = { x: ref.x + dx, y: ref.y + dy }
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
        if (distance(p, pts[pts.length - 1]) > 3 / cam.z && pts.length < 512) pts.push(p)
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
    if (advance(g, chaseSpeed.value ? step : Infinity)) g.chaseFrame = requestAnimationFrame(t => chase(g, t))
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
        if (distance(raw, snapped) > 0.5 && !pathBlocked(raw, snapped, colliders)) {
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
    pointers.delete(e.pointerId)
    clearTimeout(long)
    const g = gesture
    if (!g || !state.value) return
    if (g.kind === 'token' && g.moved) {
      commitMove(g)
      return
    }
    gesture = null
    if (g.kind === 'pan') {
      if (g.right && !g.moved) context(e)
      if (!g.moved && !g.add && g.layer) over.layerIds = []
      if (!g.moved && !g.add && g.tokens) over.selected = []
      return
    }
    const p = position(e)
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
        for (const t of state.value.scene.pieces) if (inside(t, g.p, p)) ids.add(t.id)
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
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a' && ['select', 'selectLayer'].includes(mode.value)) {
      e.preventDefault()
      if (mode.value === 'selectLayer') over.layerIds = layerMarks.value.map(m => m.id)
      else {
        over.selectedMark = undefined
        over.selected = state.value.scene.pieces.map(t => t.id)
      }
      return
    }
    if (shortcuts.undo(e) || shortcuts.redo(e)) {
      e.preventDefault()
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
    space = false
    setAlt(false)
  }
  const resize = () => {
    fit()
    if (canvas.value && state.value && canvas.value.clientWidth < 560) {
      const t = state.value.scene.pieces[0]
      if (t) {
        const mid = center()
        cam.z = Math.max(cam.z, Math.min(0.63, canvas.value.clientWidth / 640))
        cam.x = mid.x - t.x * cam.z
        cam.y = mid.y - t.y * cam.z
      }
    }
    redraw()
  }
  watch([cam, over], redraw)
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
      generation++
      commits.clear()
      over.committing = {}
    }
  })
  watch(
    [() => state.value?.board.id, () => state.value?.preview, () => state.value?.gm,
      () => state.value?.canEdit, () => state.value?.libraryManager],
    ([board], [previous]) => {
      cancel()
      generation++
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
    observer.disconnect()
    window.removeEventListener('keydown', key)
    window.removeEventListener('keyup', keyUp)
    window.removeEventListener('blur', blur)
    cancelAnimationFrame(frame)
    cancelAnimationFrame(animation)
    clearTimeout(localTimer)
    clearTimeout(long)
    clearTimeout(discardTimer)
  })
  return {
    gm,
    cam,
    chaseSpeed,
    over,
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
    focus,
    locate,
    signal,
    world,
    center,
    cancelPointer(e: PointerEvent) {
      pointers.delete(e.pointerId)
      cancel()
    },
  }
}
