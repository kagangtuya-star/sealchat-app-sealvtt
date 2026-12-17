import assert from 'node:assert/strict'
import test from 'node:test'
import { edit } from '../backend/actions.ts'
import { detectGaps, repairedMarks } from '../src/wallRepair.ts'

const board = { width: 500, height: 500 }
const line = (id, x, y, u, v, kind = 'wall', open = false) =>
  ({ id, version: 1, kind, open, points: [{ x, y }, { x: u, y: v }] })
const left = line('a', 0, 20, 40, 20)
const detect = (marks, limit = 5, tees = true) => detectGaps(marks, board, limit, tees)

test('map threshold, midpoint, exact corner and repeat scan', () => {
  const marks = [left, line('b', 43, 20, 70, 20), line('c', 73, 24, 73, 60)]
  assert.equal(detect(marks, 2.9).length, 0)
  assert.equal(detect(marks, 3).length, 1)
  const result = repairedMarks(marks, detect(marks))
  assert.deepEqual(result[1].points, [{ x: 41.5, y: 20 }, { x: 73, y: 20 }])
  assert.equal(result[1].version, 2)
  assert.equal(detect(result).length, 0)
  assert.equal(left.points[1].x, 40)
})

test('hand-drawn offset ends face each other, but snapping cannot tear an existing T joint', () => {
  const marks = [left, line('b', 43, 21, 80, 21)]
  assert.deepEqual(detect(marks)[0].point, { x: 41.5, y: 20.5 })
  assert.equal(detect([...marks, line('c', 20, 20, 20, 100)]).length, 0)
})

test('T projection leaves base intact, supports opt-out and protects existing joints', () => {
  const base = line('b', 44, 0, 44, 90)
  const marks = [left, base]
  assert.equal(detect(marks, 5, false).length, 0)
  const result = repairedMarks(marks, detect(marks))
  assert.equal(result[1], base)
  assert.deepEqual(result[0].points[1], { x: 44, y: 20 })
  assert.equal(detect([...result, line('c', 46, 0, 46, 90)]).length, 0)
})

test('portals stay fixed and require confirmation, open walls, near parallels and crossings are ignored', () => {
  for (const kind of ['door', 'window']) {
    const portal = line('p', 42, 20, 62, 20, kind, true)
    const marks = [left, portal]
    const gaps = detect(marks)
    assert.equal(gaps[0].review, true)
    assert.equal(repairedMarks(marks, gaps)[1], portal)
  }
  assert.equal(detect([left, line('b', 42, 20, 62, 20, 'wall', true)]).length, 0)
  assert.equal(detect([left, line('b', 0, 22, 40, 22)]).length, 0)
  assert.equal(detect([left, line('b', 45, 20, 80, 20), line('c', 41, 0, 41, 60, 'window')]).length, 0)
})

test('a large threshold cannot bridge a short open portal or an open wall', () => {
  for (const kind of ['door', 'window', 'wall']) {
    const marks = [left, line('b', 46, 20, 90, 20), line('p', 41, 20, 45, 20, kind, true)]
    const gaps = detect(marks, 30)
    assert.equal(gaps.length, kind === 'wall' ? 0 : 2)
    assert.ok(gaps.every(g => g.kind === '门窗' && g.review))
  }
})

test('competing targets require a choice; invalid or unauthorized batches leave marks intact', () => {
  const marks = [left, line('b', 43, 20, 70, 20), line('c', 42, 23, 42, 70)]
  const gaps = detect(marks)
  assert.deepEqual(gaps.map(g => g.kind).sort(), ['墙角', '墙角', '端点'].sort())
  assert.ok(gaps.every(g => g.review))
  assert.equal(repairedMarks(marks, gaps), undefined)
  const scene = { marks }
  const apply = (keys, gm = true) => edit(scene, board, {}, gm, { op: 'repairWalls', keys, limit: 5, tees: true })
  assert.throws(() => apply([gaps[0].key], false), { code: 'PERMISSION_DENIED' })
  assert.throws(() => apply(['bad']), { code: 'REVISION_CONFLICT' })
  assert.throws(() => apply(gaps.map(g => g.key)), { code: 'INVALID_PARAMS' })
  assert.equal(scene.marks, marks)
  apply([gaps[0].key])
  assert.equal(scene.marks[0].version, 2)
})
