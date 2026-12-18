import assert from 'node:assert/strict'
import test from 'node:test'
import { registerHooks } from 'node:module'
import { initialCatalog, initialScene } from '../src/model.ts'

// Exercise the pointer controller with delayed RPCs, without mounting a browser.
const stubs = {
  vue: `export const ref=value=>({value}), reactive=x=>x, computed=f=>({get value(){return f()}}),
    watch=()=>{}, onMounted=()=>{}, onBeforeUnmount=()=>{}`,
  './render': `export const doorAt=()=>{}, effectiveMarks=x=>x, hitDrawing=()=>false, layerOf=()=> 'play',
    pieceLayout=()=>({radius:20}), render=()=>{}, snap=x=>x`,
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
  const locks = [], writes = []
  const ui = interaction({
    state: { value: { board, scene, gm: true, canEdit: true } },
    call: async data => { if (data.op === 'lock') locks.push(data.items[0].id) },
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
  return { ui, locks, writes, drag, step }
}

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
