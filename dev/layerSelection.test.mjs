import assert from 'node:assert/strict'
import test from 'node:test'
import { edit } from '../backend/actions.ts'
import { groupDelta, inLayer, inside, inSelectionBox, joinedWalls, layerHit } from '../src/layerSelection.ts'
import { initialCatalog, initialScene } from '../src/model.ts'

const catalog = initialCatalog()
const board = catalog.maps.find(b => b.id === 'Dungeon')
const ids = marks => marks.map(({ id, version }) => ({ id, version }))
function batch(scene, layer, items, change, gm = true) {
  edit(scene, board, catalog, gm, { op: 'batchMarks', layer, items, change }, () => false)
}

test('wall batches preserve stroke styles and allow GM-only edits without changing geometry or open state', () => {
  const scene = initialScene(board)
  scene.marks = []
  const items = ['wall', 'door', 'window'].map((kind, i) => ({
    kind, open: i === 1, dash: ['dashed', 'dotted'][i],
    points: [{ x: i * 50, y: 50 }, { x: (i + 1) * 50, y: 50 }],
  }))
  const draw = () => edit(scene, board, catalog, true, { op: 'walls', replace: true, items }, () => false)
  draw()
  assert.deepEqual(scene.marks.map(m => m.dash), ['dashed', 'dotted', 'solid'])
  const before = structuredClone(scene.marks)
  const selected = ids(before.slice(0, 2))
  items[1].dash = 'bad'
  assert.throws(draw, { code: 'INVALID_PARAMS' })
  assert.throws(() => batch(scene, 'wall', selected, { dash: 'bad' }), { code: 'INVALID_PARAMS' })
  assert.throws(() => batch(scene, 'wall', selected, { dash: 'solid' }, false), { code: 'PERMISSION_DENIED' })
  assert.deepEqual(scene.marks, before)
  batch(scene, 'wall', selected, { dash: 'solid' })
  assert.deepEqual(scene.marks, before.map((m, i) => i === 2 ? m : { ...m, dash: 'solid', version: m.version + 1 }))
})

test('wall box direction distinguishes containment from crossing, including edge contact', () => {
  const a = { x: 2, y: 2 }, b = { x: 8, y: 8 }
  const segment = (x, y, u, v) => ({ kind: 'door', points: [{ x, y }, { x: u, y: v }] })
  const through = segment(0, 4, 10, 4)
  assert.equal(inSelectionBox(through, a, b), false)
  assert.equal(inSelectionBox(through, b, a), true)
  assert.equal(inSelectionBox(segment(2, 2, 8, 8), a, b), true)
  assert.equal(inSelectionBox(segment(2, 0, 2, 10), b, a), true)
  assert.equal(inSelectionBox(segment(0, 4, 4, 0), b, a), true)
  assert.equal(inSelectionBox(segment(0, 3, 3, 0), b, a), false)
  assert.equal(inSelectionBox({ ...through, kind: 'light' }, b, a), false)
})

test('shared wall endpoints move together unless detached; stale junctions and collapsed walls fail atomically', () => {
  const scene = initialScene(board)
  const [a, b] = scene.marks
  const joint = a.points[1], point = { x: 400, y: 300 }
  const door = { ...a, id: 'door', kind: 'door', points: [joint, { x: 50, y: 50 }] }
  const near = { ...a, id: 'near', points: [a.points[0], { ...joint, x: joint.x + 0.01 }] }
  scene.marks = [a, b, door, near, { ...a, kind: 'light', id: 'lamp' }]
  const linked = joinedWalls(scene.marks, joint)
  assert.deepEqual(linked, [a, b, door])
  const before = structuredClone(scene.marks)
  assert.throws(() => batch(scene, 'wall', ids([a, b]), { joint, point }), { code: 'REVISION_CONFLICT' })
  assert.throws(() => batch(scene, 'wall', ids(linked), { joint, point: door.points[1] }), { code: 'INVALID_PARAMS' })
  assert.deepEqual(scene.marks, before)
  batch(scene, 'wall', ids(linked), { joint, point })
  assert.deepEqual(scene.marks.map(m => m.points), [[a.points[0], point], [point, b.points[1]],
    [point, door.points[1]], near.points, a.points])
  batch(scene, 'wall', ids([scene.marks[0]]), { endpoint: 1, point: joint })
  assert.deepEqual(scene.marks[0].points, a.points)
  assert.deepEqual(scene.marks[1].points[0], point)
})

test('percentage scaling preserves different radii, orientation, beam and light state', () => {
  const scene = initialScene(board)
  const lights = scene.marks.filter(m => m.kind === 'light')
  lights[0].open = true
  lights[0].points[1].y += 10
  const before = structuredClone(lights)
  for (const scale of [0, -1, Infinity, 101]) assert.throws(() => batch(scene, 'light', ids(lights), { scale }))
  assert.throws(() => batch(scene, 'wall', ids([scene.marks[0]]), { scale: 0.8 }))
  batch(scene, 'light', ids(lights), { scale: 0.8 })
  const after = scene.marks.filter(m => m.kind === 'light')
  before.forEach((m, i) => {
    const [a, b] = m.points
    const end = { x: a.x + (b.x - a.x) * 0.8, y: a.y + (b.y - a.y) * 0.8 }
    assert.deepEqual(after[i], { ...m, points: [a, end], version: m.version + 1 })
  })
})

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
