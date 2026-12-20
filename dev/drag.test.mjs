import assert from 'node:assert/strict'
import test from 'node:test'
import { registerHooks } from 'node:module'
import { initialCatalog, initialScene } from '../src/model.ts'
import { projection, pieceAnchor } from '../src/projection.ts'
import { heights } from '../src/terrain.ts'

// Exercise the pointer controller with delayed RPCs, without mounting a browser.
const stubs = {
  vue: `export const ref=value=>({value}), reactive=x=>x, computed=f=>({get value(){return f()}}),
    watch=()=>{}, onMounted=()=>{}, onBeforeUnmount=()=>{}`,
  './render': `export const doorAt=()=>{}, effectiveMarks=x=>x, hitDrawing=()=>false, layerOf=()=> 'play',
    pieceLayout=()=>({radius:20}), render=()=>{}, snap=x=>x, terrainColors=()=>[]`,
  './markGeometry': 'export const corners=[], markHandle=()=>-1, transformMark=x=>x',
  './legacy/shortcuts': 'export default {}',
}
const hooks = registerHooks({
  resolve(name, context, next) {
    if (stubs[name]) return { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(stubs[name])}` }
    return next(name.startsWith('./') && !name.endsWith('.ts') ? `${name}.ts` : name, context)
  },
})
const { interaction } = await import('../src/interaction.ts')
hooks.deregister()
const tick = () => new Promise(resolve => setImmediate(resolve))

function setup(t) {
  let now = 0, serial = 0
  const frames = new Map()
  t.mock.method(performance, 'now', () => now)
  globalThis.ResizeObserver = class {}
  globalThis.requestAnimationFrame = fn => { frames.set(++serial, fn); return serial }
  globalThis.cancelAnimationFrame = id => frames.delete(id)
  t.after(() => {
    delete globalThis.ResizeObserver
    delete globalThis.requestAnimationFrame
    delete globalThis.cancelAnimationFrame
  })
  const board = initialCatalog().maps.find(m => m.id === 'Dungeon')
  const scene = initialScene(board)
  scene.marks = []
  const locks = [], releases = [], writes = []
  const ui = interaction({
    state: { value: { board, scene, gm: true, canEdit: true } },
    call: async data => {
      if (data.op === 'lock') locks.push(data.items[0].id)
      if (data.op === 'release') releases.push(data.items[0].id)
    },
    update: data => new Promise(resolve => writes.push({ data, resolve })),
    cancelDrag() {}, tell: assert.fail,
  }, { value: { setPointerCapture() {} } })
  function drag(x, y, end) {
    const e = { clientX: x, clientY: y, pointerId: 1, button: 0 }
    ui.down(e)
    e.clientX = end
    ui.move(e)
    void ui.up(e)
  }
  function step(ms) {
    now += ms
    for (const [id, fn] of [...frames]) {
      frames.delete(id)
      fn(now)
    }
  }
  return { ui, locks, releases, writes, drag, step, scene }
}

test('solid bases default on for old views and lightweight bases persist locally', t => {
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const store = new Map([['sealchat-vtt.view', '{"mode":"tilted"}']])
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => store.get(key), setItem: (key, value) => store.set(key, value),
  } })
  t.after(() => {
    if (prior) Object.defineProperty(globalThis, 'localStorage', prior)
    else delete globalThis.localStorage
  })
  const first = setup(t)
  assert.equal(first.ui.cam.lightBase, false)
  first.ui.setView({ lightBase: true })
  assert.equal(first.ui.cam.lightBase, true)
  const second = setup(t)
  assert.equal(second.ui.cam.lightBase, true)
  second.ui.setView({ lightBase: false })
  assert.equal(second.ui.cam.lightBase, false)
  assert.equal(JSON.parse(store.get('sealchat-vtt.view')).lightBase, false)
  assert.equal(first.writes.length + second.writes.length, 0)
})

test('terrain pointer strokes commit once and queue rapid edits against the prior terrain version', async t => {
  const { ui, writes, drag } = setup(t)
  ui.choose('terrain')
  ui.brush.action = 'raise'
  drag(32, 32, 220)
  drag(32, 32, 96)
  assert.equal(writes.length, 1)
  assert.equal(writes[0].data.op, 'terrain')
  assert.deepEqual([...heights(writes[0].data.terrain).slice(0, 5)], [2, 2, 2, 2, 0])
  writes[0].resolve({ revision: 1 })
  await tick()
  assert.equal(writes[1].data.terrain.version, 1)
  assert.deepEqual([...heights(writes[1].data.terrain).slice(0, 5)], [4, 4, 2, 2, 0])
  writes[1].resolve({ revision: 2 })
  await tick()
  assert.equal(ui.over.terrain, undefined)
})

test('cancelling terrain or failing an earlier stroke never publishes its dependent preview', async t => {
  const { ui, writes, drag } = setup(t)
  ui.choose('terrain', 'terrainRect')
  const e = { clientX: 32, clientY: 32, pointerId: 1, button: 0 }
  ui.down(e)
  ui.cancelPointer(e)
  assert.equal(ui.over.terrain, undefined)
  assert.equal(writes.length, 0)
  drag(32, 32, 96)
  ui.down(e)
  writes[0].resolve(undefined)
  await tick()
  await ui.up(e)
  assert.equal(ui.over.terrain, undefined)
  assert.equal(writes.length, 1)
})

test('dragging a raised figure outside the top edge keeps the original grab offset across rotation', async t => {
  const { ui, scene, writes } = setup(t)
  const token = scene.pieces[0]
  Object.assign(token, { x: 15, y: 5, standee: 'token', elevation: 1.5 })
  Object.assign(ui.cam, { x: 220, y: 180, z: 1.5, pitch: 35, yaw: 45 })
  ui.chaseSpeed.value = 0
  const view = projection(ui.cam)
  const at = p => pieceAnchor(p, token.size * scene.grid.size * .46 * ui.cam.z, true, view,
    token.elevation * scene.grid.size * ui.cam.z).body
  const start = at(token), end = at({ x: 143, y: 133 })
  const event = p => ({ clientX: p.x, clientY: p.y - 10, pointerId: 1, button: 0 })
  ui.down(event(start))
  ui.move(event(end))
  await ui.up(event(end))
  await tick()
  const point = writes[0].data.items[0].patch
  assert.ok(Math.hypot(point.x - 143, point.y - 133) < 1e-7)
  writes[0].resolve({ revision: 2 })
})

test('space measurement snaps raised bodies above the board, appends one leg and never writes a scene', async t => {
  const { ui, scene, writes } = setup(t)
  Object.assign(scene.pieces[0], { x: 120, y: 5, elevation: 3 })
  Object.assign(scene.pieces[1], { x: 450, y: 360, elevation: -1 })
  Object.assign(ui.cam, { x: 480, y: 280, z: 1.2, pitch: 35, yaw: 45 })
  ui.view.mode = 'isometric'
  ui.choose('measure')
  const body = id => ui.displayed.value.find(p => p.t.id === id).body
  const event = (p, mods) => ({ clientX: p.x, clientY: p.y, pointerId: 1, button: 0, ...mods })
  ui.down(event(body('p0')))
  ui.move(event(body('p1')))
  await ui.up(event(body('p1')))
  assert.deepEqual(ui.over.measure, [{ x: 120, y: 5, elevation: 3 }, { x: 450, y: 360, elevation: -1 }])
  scene.pieces[0].elevation = 0
  assert.equal(ui.over.measure[0].elevation, 3)
  ui.down(event(body('p1'), { shiftKey: true }))
  const end = event(body('p2'), { ctrlKey: true })
  ui.ruler.end = 2.5
  ui.move(end)
  await ui.up(end)
  assert.equal(ui.over.measure.length, 3)
  assert.equal(ui.over.measure[2].elevation, 2.5)
  ui.undoMeasure()
  assert.equal(ui.over.measure.length, 2)
  ui.undoMeasure()
  assert.deepEqual(ui.over.measure, [])
  assert.equal(writes.length, 0)
})

test('wheel previews a group turn, wraps headings and commits one batch without zooming', async t => {
  const { ui, scene, writes } = setup(t)
  ui.over.selected = ['p0', 'p1']
  scene.pieces[0].rotation = 350
  scene.pieces[1].rotation = 40
  const z = ui.cam.z
  ui.wheel({ ctrlKey: true, deltaY: 100 })
  ui.wheel({ ctrlKey: true, shiftKey: true, deltaY: 100 })
  assert.equal(ui.cam.z, z)
  assert.deepEqual(ui.posturePieces.value.map(p => p.rotation), [10, 60])
  assert.equal(writes.length, 0)
  ui.finishPosture()
  await tick()
  assert.equal(writes.length, 1)
  assert.deepEqual(writes[0].data.items.map(i => i.patch), [{ rotation: 10 }, { rotation: 60 }])
  writes[0].resolve(undefined)
  await tick()
  assert.deepEqual(ui.posturePieces.value.map(p => p.rotation), [350, 40])
})

test('tilt drag previews from its start and cancellation never writes', async t => {
  const { ui, writes } = setup(t)
  ui.cam.pitch = 45
  ui.over.selected = ['p0']
  ui.adjustPosture('tilt', 50, true, 'drag')
  ui.adjustPosture('tilt', -120, true, 'drag')
  assert.equal(ui.posturePieces.value[0].tilt, -120)
  ui.adjustPosture('tilt', -200, true, 'drag')
  assert.equal(ui.posturePieces.value[0].tilt, -180)
  ui.adjustPosture('tilt', 200, true, 'drag')
  assert.equal(ui.posturePieces.value[0].tilt, 180)
  ui.finishPosture(true)
  await tick()
  assert.equal(ui.posturePieces.value[0].tilt ?? 0, 0)
  assert.equal(writes.length, 0)
})

test('rapid group height steps retain differences, clamp and wait for each version', async t => {
  const { ui, scene, writes } = setup(t)
  ui.cam.pitch = 45
  ui.over.selected = ['p0', 'p1']
  scene.pieces[1].elevation = 99.5
  const apply = ({ data, resolve }) => {
    for (const { id, patch } of data.items) {
      const t = scene.pieces.find(p => p.id === id)
      Object.assign(t, patch)
      t.version++
    }
    resolve({ revision: 2 })
  }
  ui.adjustHeight(1)
  ui.adjustHeight(.5)
  await tick()
  assert.equal(writes.length, 1)
  assert.deepEqual(writes[0].data.items.map(i => i.patch), [{ elevation: 1 }, { elevation: 100 }])
  apply(writes[0])
  await tick()
  assert.deepEqual(writes[1].data.items, [{ id: 'p0', version: 2, patch: { elevation: 1.5 } }])
  apply(writes[1])
  ui.adjustHeight(0, false)
  await tick()
  assert.deepEqual(writes[2].data.items.map(i => i.patch), [{ elevation: 0 }, { elevation: 0 }])
  apply(writes[2])
})

test('a cycled figure keeps priority for the HUD and the next drag, even at identical coordinates', async t => {
  const { ui, scene, writes } = setup(t)
  const [back, front] = scene.pieces
  Object.assign(front, { x: back.x, y: back.y })
  Object.assign(ui.cam, { pitch: 35, yaw: 45 })
  ui.chaseSpeed.value = 0
  const { x, y } = pieceAnchor(back, 29.44, false, projection(ui.cam)).body
  const e = { clientX: x, clientY: y, pointerId: 1, button: 0 }
  ui.down(e)
  await ui.up(e)
  assert.deepEqual(ui.overlaps.value, [front.id, back.id])
  ui.cyclePiece()
  ui.dbl(e)
  assert.equal(ui.menu.value.tokens[0].id, back.id)
  ui.menu.value = undefined
  ui.down(e)
  ui.move({ ...e, clientX: x + 90 })
  await ui.up(e)
  await tick()
  assert.equal(writes[0].data.items[0].id, back.id)
  writes[0].resolve({ revision: 2 })
})

test('pinch follows the moving midpoint without changing the ground anchor', t => {
  const { ui } = setup(t)
  Object.assign(ui.cam, { pitch: 35, yaw: 45 })
  ui.mode.value = 'pan'
  const touch = (pointerId, clientX, clientY) => ({ pointerId, clientX, clientY, pointerType: 'touch', button: 0 })
  const anchor = ui.world({ x: 110, y: 140 })
  ui.down(touch(1, 60, 140))
  ui.down(touch(2, 160, 140))
  ui.move(touch(1, 70, 150))
  ui.move(touch(2, 270, 150))
  const p = projection(ui.cam).project(anchor)
  assert.ok(Math.hypot(p.x - 170, p.y - 150) < 1e-7)
  assert.ok(Math.abs(ui.cam.z - 2) < 1e-7)
})

test('a touch pinch preserves the previous measurement and one-finger continuation only pans', async t => {
  const { ui, writes } = setup(t)
  ui.view.mode = 'isometric'
  Object.assign(ui.cam, { x: 100, pitch: 35, yaw: 45 })
  ui.choose('measure')
  const route = [{ x: 10, y: 20, elevation: 1 }, { x: 120, y: 180, elevation: 2 }]
  ui.over.measure = route
  const touch = (pointerId, clientX, clientY) => ({ pointerId, clientX, clientY, pointerType: 'touch', button: 0 })
  const a = touch(1, 60, 140), b = touch(2, 160, 140)
  ui.down(a)
  assert.notDeepEqual(ui.over.measure, route)
  ui.down(b)
  ui.move(touch(2, 240, 140))
  await ui.up(b)
  const from = ui.cam.x
  ui.move(touch(1, 100, 140))
  await ui.up(a)
  assert.equal(ui.cam.x, from + 40)
  assert.deepEqual(ui.over.measure, route)
  ui.down(a)
  ui.down(b)
  ui.cancelPointer(a)
  ui.cancelPointer(b)
  assert.deepEqual(ui.over.measure, route)
  assert.equal(writes.length, 0)
})

test('switching from a touch drag to pinch releases the lock and restores selection without committing', async t => {
  const { ui, locks, releases, writes } = setup(t)
  globalThis.window = { setTimeout }
  t.after(() => { delete globalThis.window })
  ui.chaseSpeed.value = 0
  ui.over.selected = ['p1']
  const touch = (pointerId, clientX, clientY) => ({ pointerId, clientX, clientY, pointerType: 'touch', button: 0 })
  ui.down(touch(1, 608, 480))
  ui.move(touch(1, 700, 480))
  assert.equal(ui.over.drag.p0.x, 700)
  ui.down(touch(2, 750, 540))
  await ui.up(touch(2, 750, 540))
  await ui.up(touch(1, 700, 480))
  await tick()
  assert.deepEqual(ui.over.drag, {})
  assert.deepEqual(ui.over.selected, ['p1'])
  assert.deepEqual(locks, ['p0'])
  assert.deepEqual(releases, ['p0'])
  assert.equal(writes.length, 0)
})

test('two-finger twist snaps a quarter turn about the gesture midpoint', async t => {
  const { ui, step, writes } = setup(t)
  globalThis.matchMedia = () => ({ matches: false })
  t.after(() => { delete globalThis.matchMedia })
  ui.view.mode = 'isometric'
  ui.view.pitch = 35
  Object.assign(ui.cam, { x: 200, pitch: 35, yaw: 45 })
  ui.choose('pan')
  const touch = (pointerId, clientX, clientY) => ({ pointerId, clientX, clientY, pointerType: 'touch', button: 0 })
  const anchor = ui.world({ x: 170, y: 140 })
  ui.down(touch(1, 110, 140))
  ui.down(touch(2, 230, 140))
  ui.move(touch(1, 170, 80))
  ui.move(touch(2, 170, 200))
  await ui.up(touch(1, 170, 80))
  await ui.up(touch(2, 170, 200))
  step(350)
  const p = projection(ui.cam).project(anchor)
  assert.ok(Math.hypot(p.x - 170, p.y - 140) < 1e-7)
  assert.equal(ui.cam.yaw, 135)
  assert.equal(writes.length, 0)
})

test('starting a stroke on the backdrop pans instead of drawing against the board edge', async t => {
  const { ui } = setup(t)
  Object.assign(ui.cam, { x: 200, y: 250, pitch: 35, yaw: 45 })
  ui.tool.value = ui.mode.value = 'brush'
  const e = { clientX: 20, clientY: 30, pointerId: 1, button: 0 }
  ui.down(e)
  const end = { ...e, clientX: 90, clientY: 75 }
  ui.move(end)
  await ui.up(end)
  assert.equal(ui.over.draft, undefined)
  assert.equal(ui.over.pending.length, 0)
  assert.deepEqual([ui.cam.x, ui.cam.y], [270, 295])
})

test('templates snap both controls, allow free drawing and discard collapsed drafts', async t => {
  const { ui, scene } = setup(t)
  Object.assign(scene.grid, { type: 'square', snap: true, size: 10, x: 0, y: 0 })
  ui.tool.value = 'cone'
  ui.mode.value = 'circle'
  const e = { clientX: 107, clientY: 112, pointerId: 1, button: 0 }
  ui.down(e)
  ui.move({ ...e, clientX: 129, clientY: 110 })
  assert.deepEqual(ui.over.draft.points, [{ x: 110, y: 110 }, { x: 130, y: 110 }])
  ui.move({ ...e, clientX: 129, ctrlKey: true })
  assert.deepEqual(ui.over.draft.points[1], { x: 129, y: 112 })
  ui.move({ ...e, clientX: 114 })
  await ui.up({ ...e, clientX: 114 })
  assert.equal(ui.over.pending.length, 0)
  assert.equal(ui.over.draft, undefined)
  ui.down({ ...e, metaKey: true })
  assert.deepEqual(ui.over.draft.points[0], { x: 107, y: 112 })
  ui.ink.templateSnap = false
  ui.move({ ...e, clientX: 129 })
  assert.deepEqual(ui.over.draft.points[1], { x: 129, y: 112 })
})

for (const kind of ['circle', 'ring', 'cone', 'beam']) {
  test(`${kind} rounds distance along the pointer direction only while snapping`, t => {
    const { ui, scene } = setup(t)
    Object.assign(scene.grid, { type: 'square', snap: true, size: 40, x: 0, y: 0 })
    ui.tool.value = 'cone'
    ui.mode.value = kind
    const e = { clientX: 82, clientY: 77, pointerId: 1, button: 0 }
    ui.down(e)
    const drag = { ...e, clientX: 122, clientY: 136 }
    ui.move(drag)
    assert.deepEqual(ui.over.draft.points, [{ x: 80, y: 80 }, { x: 128, y: 144 }])
    for (const key of ['ctrlKey', 'metaKey']) {
      ui.move({ ...drag, [key]: true })
      assert.deepEqual(ui.over.draft.points[1], { x: 122, y: 136 })
    }
    scene.grid.snap = false
    ui.move(drag)
    assert.deepEqual(ui.over.draft.points[1], { x: 122, y: 136 })
    scene.grid.snap = true
    scene.grid.type = 'none'
    ui.move(drag)
    assert.deepEqual(ui.over.draft.points[1], { x: 122, y: 136 })
  })
}

test('rectangle corners align with offset grid lines instead of cell centers', t => {
  const { ui, scene } = setup(t)
  Object.assign(scene.grid, { type: 'square', snap: true, size: 40, x: 7, y: -3 })
  ui.tool.value = 'cone'
  ui.mode.value = 'rect'
  const e = { clientX: 90, clientY: 73, pointerId: 1, button: 0 }
  ui.down(e)
  ui.move({ ...e, clientX: 164, clientY: 163 })
  assert.deepEqual(ui.over.draft.points, [{ x: 87, y: 77 }, { x: 167, y: 157 }])
  scene.grid.snap = false
  ui.move({ ...e, clientX: 164, clientY: 163 })
  assert.deepEqual(ui.over.draft.points[1], { x: 164, y: 163 })
})

test('personal chase speed uses grid units, release finishes immediately and zero follows directly', async t => {
  const { ui, step, writes } = setup(t)
  assert.equal(ui.chaseSpeed.value, 10)
  const e = { clientX: 608, clientY: 480, pointerId: 1, button: 0 }
  ui.down(e)
  e.clientX = 864
  ui.move(e)
  step(100)
  assert.equal(ui.over.drag.p0.x, 672)
  ui.chaseSpeed.value = 5
  step(100)
  assert.equal(ui.over.drag.p0.x, 704)
  void ui.up(e)
  step(100)
  assert.equal(ui.over.committing.p0.x, 864)
  assert.deepEqual(ui.over.drag, {})
  ui.chaseSpeed.value = 0
  ui.down(e)
  e.clientX = 608
  ui.move(e)
  assert.equal(ui.over.drag.p0.x, 608)
  void ui.up(e)
  await tick()
  writes[0].resolve({ revision: 2 })
  await tick()
  writes[1].resolve({ revision: 3 })
})

test('immediate re-grab chains versions, unrelated tokens do not wait', async t => {
  const { ui, locks, writes, drag } = setup(t)
  drag(608, 480, 736)
  drag(736, 480, 800)
  drag(544, 608, 672)
  assert.equal(ui.over.committing.p0.x, 800)
  assert.deepEqual(locks, ['p0', 'p1'])
  await tick()
  assert.equal(writes.length, 2)
  writes[0].resolve({ revision: 2 })
  await tick()
  assert.equal(ui.over.committing.p0.x, 800)
  assert.equal(writes[2].data.items[0].version, 2)
  assert.deepEqual(writes[2].data.items[0].patch, { x: 800, y: 480 })
  writes[1].resolve({ revision: 3 })
  writes[2].resolve({ revision: 4 })
  await tick()
  assert.deepEqual(ui.over.committing, {})
})

test('failed move discards dependent predictions without submitting stale coordinates', async t => {
  const { ui, locks, writes, drag } = setup(t)
  drag(608, 480, 736)
  drag(736, 480, 800)
  await tick()
  writes[0].resolve(undefined)
  await tick()
  assert.deepEqual(locks, ['p0'])
  assert.equal(writes.length, 1)
  assert.deepEqual(ui.over.committing, {})
  drag(608, 480, 672)
  await tick()
  assert.equal(writes[1].data.items[0].version, 1)
  writes[1].resolve({ revision: 2 })
})
