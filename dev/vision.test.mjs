import assert from 'node:assert/strict'
import test from 'node:test'
import { applyLightPatch, initialCatalog, initialScene as starter, lightPatch, maskSize, packMask, unpackMask } from '../src/model.ts'
import { edit } from '../backend/actions.ts'
import { explore, lightingFrame } from '../backend/sight.ts'
import { openScene as initialScene } from './open-scene.mjs'

const catalog = initialCatalog()
const board = catalog.maps.find(m => m.id === 'Dungeon')

test('preview patches survive dropped frames, edge deletions and partial final blocks', () => {
  const base = '0'.repeat(1001)
  const edges = '00101230020456'
  for (const [mask, detail] of [[base, edges], [base.slice(1) + '3', '0010123'],
    ['2' + base.slice(1), ''], ['3'.repeat(1001), '0041234']]) {
    const patch = lightPatch(base, mask, edges, detail)
    assert.deepEqual(applyLightPatch(base, edges, JSON.parse(JSON.stringify(patch))), { mask, edges: detail })
    if (mask === base) assert.ok(JSON.stringify(patch).length < 100)
  }
})

test('incremental lighting agrees with independent point tests and full projections', () => {
  const scene = starter(board)
  const { rows, cols, step } = maskSize(board)
  let prior = explore(scene, board, true)
  const geometry = prior.view.geometry
  const staticLight = [...prior.view.fields.values()].at(-1)
  for (const change of [
    { x: 740, y: 452, sight: 3, lit: true, light: 1, dim: 4 },
    { x: 810, angle: 72, rotation: 95 }, { hidden: true }, { hidden: false, shareVision: false, lit: false },
    { x: 1200 }, { x: 800, shareVision: true, angle: 360, sight: 5 },
  ]) {
    Object.assign(scene.pieces[0], change)
    const expected = explore(structuredClone(scene), board, true)
    const next = explore(scene, board, true, prior)
    assert.equal(next.view.geometry, geometry)
    assert.ok([...next.view.fields.values()].includes(staticLight))
    for (const k of ['mask', 'edges', 'memory', 'player']) assert.deepEqual(next[k], expected[k])
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
      const v = next.view.visibility({ x: (x + 0.5) * step, y: (y + 0.5) * step })
      const i = y * cols + x
      assert.equal(+next.mask[i], v === 1 && scene.memory[i] !== '1' ? 0 : v)
    }
    prior = next
  }
  scene.marks.find(m => m.kind === 'door').open = true
  const open = explore(scene, board, false, prior)
  assert.notEqual(open.view.geometry, geometry)
  assert.deepEqual(open.player, explore(scene, board, false).player)
  scene.memory = ''
  assert.equal(explore(scene, board, true, open).mask, explore(scene, board, false).mask)
})

test('the dungeon gate hides the eastern crypt and its light until opened', () => {
  const scene = starter(board)
  const closed = explore(scene, board, false).player
  assert.deepEqual(closed.pieces.map(p => p.id), ['p0', 'p1', 'p2', 'p3', 'p4'])
  assert.ok(closed.glows.length > 0 && !closed.glows.some(g => g.x === 1376))
  assert.equal(closed.marks.length, 0)
  scene.marks.find(m => m.kind === 'door').open = true
  const open = explore(scene, board, false).player
  assert.ok(open.pieces.some(p => p.id === 'p5'))
  assert.ok(open.glows.some(g => g.x === 1376))
})
const lighting = (scene, patch, gm = true) =>
  edit(scene, board, catalog, gm, { op: 'lighting', ...patch }, () => false)

test('only the GM can set map speed, including on older maps', () => {
  const scene = initialScene(board)
  const set = (moveSpeed, gm = true) => edit(scene, board, catalog, gm,
    { op: 'grid', grid: { ...scene.grid, moveSpeed } }, () => false)
  set(undefined)
  assert.equal(scene.grid.moveSpeed, 4)
  assert.throws(() => set(6, false), { code: 'PERMISSION_DENIED' })
  for (const speed of [0, 21, NaN]) assert.throws(() => set(speed), { code: 'INVALID_PARAMS' })
  set(3)
  assert.equal(scene.grid.moveSpeed, 3)
})

test('preview projects visible glows without hidden light handles or markers', () => {
  const scene = initialScene(board)
  scene.fogEnabled = true
  const light = (x, open = false) => ({
    kind: 'light', points: [{ x, y: 480 }, { x: x + 60, y: 480 }], color: '#ffd880', open,
  })
  scene.marks.push(light(620), light(650, true), light(1490))
  const { player } = explore(scene, board, false)
  assert.deepEqual(player.glows, [{ x: 620, y: 480, radius: 60, color: '#ffd880', opacity: 1 }])
  assert.equal(player.marks.length, 0)
})

test('imported light distinguishes bright and dim ranges inside the cone', () => {
  const scene = initialScene(board)
  scene.fogEnabled = scene.dark = true
  const { x, y } = scene.pieces[0]
  scene.marks.push({
    kind: 'light', points: [{ x, y }, { x: x + 120, y }], color: '#ffeebb',
    beam: { direction: 90, angle: 60, bright: 0.5 },
  })
  const { view } = explore(scene, board, false)
  assert.equal(view.visibility({ x: x + 30, y }), 2)
  assert.equal(view.visibility({ x: x + 90, y }), 3)
  assert.equal(view.visibility({ x: x - 30, y }), 1)
})

test('transient vision matches the destination without persisting intermediate exploration', () => {
  const scene = initialScene(board)
  scene.fogEnabled = scene.dark = true
  Object.assign(scene.pieces[0], { lit: true, light: 2, dim: 4 })
  scene.marks.push({ kind: 'wall', points: [{ x: 870, y: 0 }, { x: 870, y: 850 }] })
  const projection = explore(scene, board, true)
  const { mask } = projection
  const saved = structuredClone(scene)
  const point = { x: 932, y: 400 }
  const frame = lightingFrame(scene, board, { poses: new Map([['p0', point]]) }, projection)
  assert.equal(frame.view.geometry, projection.view.geometry)
  assert.deepEqual(scene, saved)
  assert.notEqual(frame.mask, mask)
  assert.equal(explore(scene, board, false).mask, mask)
  Object.assign(scene.pieces[0], point)
  assert.equal(frame.mask, explore(scene, board, false).mask)
  assert.ok(packMask(frame.mask).length + frame.edges.length < 15000)
  for (const data of [frame.mask, '031', '1230', '02130']) assert.equal(unpackMask(packMask(data), data.length), data)
})

test('fog pauses manual cover and party vision without erasing exploration', () => {
  const scene = initialScene(board)
  assert.equal(explore(scene, board, true).mask, '')
  assert.throws(() => lighting(scene, { fogEnabled: true }, false), { code: 'PERMISSION_DENIED' })
  lighting(scene, { fogEnabled: true })
  assert.equal(scene.dynamic, true)
  assert.equal(scene.dark, false)
  const { mask, edges } = explore(scene, board, true)
  assert.ok(edges.length > 0)
  const memory = scene.memory
  scene.marks.push({ kind: 'fog', points: [{ x: 0, y: 0 }, { x: board.width, y: board.height }] })
  assert.equal(explore(scene, board, true).player.pieces.length, 0)
  lighting(scene, { fogEnabled: false })
  const paused = explore(scene, board, true)
  assert.equal(paused.player.pieces.length, scene.pieces.length)
  assert.equal(paused.mask + paused.edges, '')
  assert.equal(scene.memory, memory)
  lighting(scene, { fogEnabled: true })
  assert.equal(explore(scene, board, true).player.pieces.length, 0)
  scene.marks = []
  assert.equal(explore(scene, board, true).mask, mask)
})

test('legacy scene retains visibility and subcell samples match the worker', () => {
  const scene = initialScene(board)
  delete scene.fogEnabled
  lighting(scene, { dark: true })
  Object.assign(scene.pieces[0], { lit: true, light: 2, dim: 4 })
  const { mask, edges, view } = explore(scene, board, true)
  const { cols, rows, step } = maskSize(board)
  assert.equal(mask.length, cols * rows)
  assert.ok(mask.includes('3') && edges.length > 0 && edges.length <= 1536 * 7)
  for (let k = 0; k < edges.length; k += 7) {
    const i = parseInt(edges.slice(k, k + 3), 36)
    const packed = parseInt(edges.slice(k + 3, k + 7), 36)
    for (let j = 0; j < 9; j++) {
      const v = view.visibility({
        x: (i % cols + (j % 3 + 0.5) / 3) * step,
        y: (Math.floor(i / cols) + (Math.floor(j / 3) + 0.5) / 3) * step,
      })
      assert.equal((packed >> (2 * j)) & 3, v === 1 && scene.memory[i] !== '1' ? 0 : v)
    }
  }
})
