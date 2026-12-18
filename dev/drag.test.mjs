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
  globalThis.ResizeObserver = class {}
  globalThis.cancelAnimationFrame = () => {}
  t.after(() => {
    delete globalThis.ResizeObserver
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
  return { ui, locks, writes, drag }
}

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
