import test from 'node:test'
import assert from 'node:assert/strict'
import { initialCatalog, initialScene } from '../src/model.ts'
import { edit } from '../backend/actions.ts'
import { advance, enqueue, revise, placeBubble } from '../src/dialogue.ts'

test('only GM binds a token, copies are independent and unbinding is explicit', () => {
  const catalog = initialCatalog(), board = catalog.maps.find(m => m.id === 'Dungeon')
  const scene = initialScene(board)
  const t = scene.pieces[0]
  const write = (identityId, gm = true, copy = false) => edit(scene, board, catalog, gm,
    { op: 'batch', copy, items: [{ id: t.id, version: t.version, patch: { identityId } }] }, () => false)
  assert.throws(() => write('a', false), { code: 'PERMISSION_DENIED' })
  for (const id of [' ', 'x'.repeat(101), 3, {}]) assert.throws(() => write(id), { code: 'INVALID_PARAMS' })
  write('role')
  write('', true, true)
  assert.equal(t.identityId, 'role')
  assert.equal(scene.pieces.at(-1).identityId, undefined)
  assert.throws(() => write('', false), { code: 'PERMISSION_DENIED' })
  write('')
  assert.equal(t.identityId, '')
})

test('merged lines can be edited and individually revoked, queues stay bounded and expire', () => {
  const q = []
  const add = at => enqueue(q, { at, text: 'hello', id: String(at) })
  add(0); add(500); add(1500)
  revise(q, '500', 'edited', 1700)
  revise(q, '0', '', 1750)
  assert.equal(q[0].lines[0].text, 'edited')
  revise(q, '500', '', 1800)
  assert.equal(q[0].lines[0].id, '1500')
  add(2500); add(3400); add(4300); add(5200)
  assert.equal(q.length, 4)
  assert.equal(q[1].lines[0].id, '3400')
  advance(q, 30000)
  assert.equal(q.length, 0)
})

test('bubbles avoid adjacent speakers, flip at the top and fit narrow screens', () => {
  const busy = []
  const place = (x, top) => placeBubble(x, top, top + 60, 100, 40, 360, 480, busy)
  const first = place(130, 120), second = place(170, 120)
  assert.ok(second.x >= first.x + 100)
  assert.equal(place(355, 12).below, true)
  assert.ok(busy.every(r => r.x >= 8 && r.x + r.w <= 352))
  const side = placeBubble(160, 180, 230, 100, 40, 360, 480, [], [{ x: 185, y: 115, w: 40, h: 40 }])
  assert.ok(side.x + 100 < 185)
})
