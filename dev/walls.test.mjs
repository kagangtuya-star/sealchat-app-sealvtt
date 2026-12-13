import assert from 'node:assert/strict'
import test from 'node:test'
import { parseWalls, exportWalls, ddDocument, mapGeometry } from '../src/wallData.ts'
import { initialCatalog, initialScene } from '../src/model.ts'
import { edit } from '../backend/actions.ts'
import { explore } from '../backend/sight.ts'

const catalog = initialCatalog()
const board = catalog.maps.find(m => m.id === 'Ruin')
const read = (obj, objects) => parseWalls(JSON.stringify(obj), board, objects)

test('DD2VTT preserves the board grid, wall types and open states without exporting scene data', () => {
  const shifted = { ...board, grid: { ...board.grid, x: -16, y: -8 } }
  const items = ['wall', 'door', 'window'].flatMap((kind, i) => [true, false].map(open => ({
    kind, open, points: [{ x: 0, y: i * 64 }, { x: 1600, y: 1024 }],
  })))
  const data = ddDocument(shifted, items, 'test')
  assert.equal(data.image, 'test')
  assert.equal(data.line_of_sight.length, 1)
  assert.equal(data.portals.length, 5)
  assert.deepEqual(data.resolution.map_origin, { x: 0.25, y: 0.125 })
  const result = mapGeometry(data, board)
  assert.deepEqual(result.grid, shifted.grid)
  assert.deepEqual(result.walls, [items[1], items[0], ...items.slice(2)])
  assert.throws(() => mapGeometry({ ...data, line_of_sight: Array(351).fill(data.line_of_sight[0]) }, board), /350/)
  assert.throws(() => mapGeometry({ resolution: { map_size: [0, 4] } }, board))
})

test('AI paths split into independent segments and JSON round trips only geometry and state', () => {
  const { items } = read({ units: 'normalized', walls: [
    [[0, 0], [0.5, 0], [0.5, 1]], { kind: 'door', open: true, points: [[0, 0], [1, 1]] },
  ] })
  assert.equal(items.length, 3)
  assert.deepEqual(items[1].points, [{ x: board.width / 2, y: 0 }, { x: board.width / 2, y: board.height }])
  const json = exportWalls(board, [...items, { kind: 'fog' }])
  assert.deepEqual(parseWalls(json, board).items, items)
  assert.equal(parseWalls(json, { width: 100, height: 200 }).items[2].points[1].y, 200)
})

test('DD2VTT offsets, crop, object toggle, portals and repeated points', () => {
  const dd = {
    format: 0.3, resolution: { map_origin: { x: 3, y: 2 }, map_size: { x: 10, y: 8 }, pixels_per_grid: 128 },
    line_of_sight: [[{ x: 2, y: 2 }, { x: 4, y: 4 }, { x: 4, y: 4 }]],
    objects_line_of_sight: [[[3, 2], [4, 3]]],
    portals: [true, false].map(closed => ({ closed, bounds: [[4, 4], [5, 4]] })),
    image: 'not copied',
  }
  const result = read(dd)
  assert.equal(result.clipped, 1)
  assert.equal(result.skipped, 1)
  assert.deepEqual(result.items[0].points[0], { x: 0, y: board.height / 8 })
  assert.deepEqual(result.items.map(m => m.open), [false, false, false, true])
  assert.equal(read(dd, false).items.length, 3)
})

test('invalid data cannot silently replace walls', () => {
  for (const bad of [{ version: 2, walls: [] }, { walls: [[[1, 2], ['3', 4]]] },
    { units: 'normalized', walls: [[[1, 2], [3, 4]]] }, { line_of_sight: [] },
    { walls: [{ kind: 'light', points: [[1, 2], [3, 4]] }] }]) assert.throws(() => read(bad))
})

test('wall batches are GM-only, atomic, private and preserve unrelated marks on replace', () => {
  const scene = initialScene(board)
  const apply = (items, replace = false, gm = true) =>
    edit(scene, board, catalog, gm, { op: 'walls', items, replace }, () => false)
  const { items } = read([[[5, 10], [6, 10], [6, 12]]])
  assert.throws(() => apply(items, false, false), { code: 'PERMISSION_DENIED' })
  apply(items)
  assert.equal(scene.marks.length, 2)
  assert.equal(explore(scene, board, false).player.marks.length, 0)
  const before = structuredClone(scene)
  for (const bad of [{ kind: 'fog' }, { open: 'false' }, { points: [{ x: 1, y: 1 }, { x: -1, y: 1 }] }]) {
    assert.throws(() => apply([...items, { ...items[0], ...bad }], true), { code: 'INVALID_PARAMS' })
    assert.deepEqual(scene, before)
  }
  scene.marks.push({ kind: 'light', points: items[0].points })
  apply([items[1]], true)
  assert.deepEqual(scene.marks.map(m => m.kind), ['light', 'wall'])
})
