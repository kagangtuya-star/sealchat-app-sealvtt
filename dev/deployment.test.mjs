import test from 'node:test'
import assert from 'node:assert/strict'
import { arrange } from '../src/deployment.ts'
import { defaultGrid, distance, initialCatalog, initialScene } from '../src/model.ts'
import { edit } from '../backend/actions.ts'

const catalog = initialCatalog()
const board = catalog.maps[0]
const grid = { ...defaultGrid, x: 13, y: -7 }
const snap = (p, g) => {
  if (!g.snap || g.type === 'none') return p
  const cell = (v, offset) => (Math.floor((v - offset) / g.size) + .5) * g.size + offset
  return { x: cell(p.x, g.x), y: cell(p.y, g.y) }
}
const layout = { mode: 'matrix', columns: 3, gap: 0, angle: 0, radius: 5, seed: 123 }
const sizes = [2, 1, .5, 1.5, 3, 1, 1]
const at = { x: 1599, y: 1 }
for (const mode of ['matrix', 'line', 'random', 'stack']) {
  test(`${mode}: stable mixed sizes at map edge`, () => {
    const run = () => arrange(sizes, at, grid, board, { ...layout, mode }, snap)
    const { points, error } = run()
    assert.equal(error, '')
    assert.deepEqual(points, run().points)
    points.forEach((p, i) => {
      const r = sizes[i] * grid.size / 2
      assert(p.x >= r && p.x <= board.width - r && p.y >= r && p.y <= board.height - r)
      assert.deepEqual(snap(p, grid), p)
      if (mode === 'stack') assert.deepEqual(p, points[0])
      else for (let j = 0; j < i; j++)
        assert(distance(p, points[j]) >= (sizes[i] + sizes[j]) * grid.size / 2)
    })
  })
}
test('no grid, direction and insufficient room', () => {
  const { points } = arrange([1, 2], { x: 500, y: 500 }, { ...grid, type: 'none' }, board,
    { ...layout, mode: 'line', gap: .25, angle: 90 }, snap)
  assert.equal(points[0].x, points[1].x)
  assert.equal(points[1].y - points[0].y, 112)
  assert(arrange(sizes, at, grid, board, { ...layout, mode: 'random', radius: 1 }, snap).error)
  assert(arrange([20, 20], at, grid, board, layout, snap).error)
})
test('numbering is per template, respects visibility, and rolls over after Z', () => {
  const scene = initialScene(board)
  const spawn = (numbering, n, gm = true) => {
    const items = Array.from({ length: n }, () => ({ asset: 'Wizard', x: 100, y: 200 }))
    edit(scene, board, catalog, gm, { op: 'spawn', items, numbering }, () => false)
    return scene.pieces.slice(-n).map(t => t.name)
  }
  assert.deepEqual(spawn('off', 2), ['法师', '法师'])
  assert.deepEqual(spawn('number', 2), ['法师 1', '法师 2'])
  scene.pieces.at(-1).hidden = true
  assert.deepEqual(spawn('number', 1, false), ['法师 2'])
  scene.pieces.at(-1).asset = 'Fighter'
  assert.deepEqual(spawn('number', 1, false), ['法师 2'])
  assert.equal(spawn('letter', 24)[0], '法师 A')
  assert.deepEqual(spawn('letter', 3), ['法师 Y', '法师 Z', '法师 AA'])
  assert.throws(() => spawn('invalid', 1), { code: 'INVALID_PARAMS' })
  assert.throws(() => spawn('off', 25), { code: 'INVALID_PARAMS' })
})
