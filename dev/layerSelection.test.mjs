import assert from 'node:assert/strict'
import test from 'node:test'
import { edit } from '../backend/actions.ts'
import { groupDelta, inLayer, inside, layerHit } from '../src/layerSelection.ts'
import { initialCatalog, initialScene } from '../src/model.ts'

const catalog = initialCatalog()
const board = catalog.maps.find(b => b.id === 'Dungeon')
const ids = marks => marks.map(({ id, version }) => ({ id, version }))
function batch(scene, layer, items, change, gm = true) {
  edit(scene, board, catalog, gm, { op: 'batchMarks', layer, items, change }, () => false)
}

test('light selection uses centers, not overlapping illumination; hit tolerance is in screen pixels', () => {
  const lights = initialScene(board).marks.filter(m => inLayer(m, 'light'))
  const a = lights[0].points[0]
  const p = { x: a.x + 20, y: a.y }
  assert.equal(layerHit(lights, p, 1), undefined)
  assert.equal(layerHit(lights, p, 0.5), lights[0])
  assert.ok(inside(a, p, { x: 0, y: 0 }))
  assert.equal(layerHit(lights, { x: 800, y: 288 }, 1), undefined)
})

test('batch validation is atomic, GM only and layer scoped', () => {
  const scene = initialScene(board)
  const before = structuredClone(scene)
  const [a, b] = ids(scene.marks)
  const change = { open: true }
  assert.throws(() => batch(scene, 'wall', [a, b], change, false), { code: 'PERMISSION_DENIED' })
  assert.throws(() => batch(scene, 'wall', [a, { ...b, version: 0 }], change), { code: 'REVISION_CONFLICT' })
  assert.throws(() => batch(scene, 'wall', [a, a], change))
  assert.throws(() => batch(scene, 'light', [a], { remove: true }))
  assert.throws(() => batch(scene, 'wall', [a], { endpoint: 0, point: scene.marks[0].points[1] }))
  assert.deepEqual(scene, before)
  batch(scene, 'wall', [a, b], { remove: true })
  assert.deepEqual(scene.marks, before.marks.slice(2))
})

test('group moves keep spacing; editing mixed lights preserves beam, color and off-board radius', () => {
  const scene = initialScene(board)
  const lights = () => scene.marks.filter(m => m.kind === 'light')
  const before = lights()
  const move = groupDelta(before, { x: 500, y: -500 }, board)
  assert.deepEqual(move, { x: 224, y: -288 })
  batch(scene, 'light', ids(before), { move })
  lights().forEach((m, i) => assert.deepEqual(m.points, before[i].points.map(p => ({ x: p.x + 224, y: p.y - 288 }))))
  batch(scene, 'light', ids(lights()), { radius: 512 })
  lights().forEach((m, i) => {
    assert.equal(Math.abs(m.points[1].x - m.points[0].x), 512)
    assert.equal(m.color, before[i].color)
    assert.deepEqual(m.beam, before[i].beam)
  })
  const positions = lights().map(m => m.points)
  batch(scene, 'light', ids(lights()), { color: '#ffffff' })
  assert.deepEqual(lights().map(m => m.points), positions)
  assert.ok(lights().every(m => m.color === '#ffffff'))
})
