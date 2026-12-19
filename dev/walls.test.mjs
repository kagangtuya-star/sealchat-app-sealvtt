import assert from 'node:assert/strict'
import test from 'node:test'
import { parseWalls, exportWalls, ddDocument, mapGeometry } from '../src/wallData.ts'
import { blocksMovement, blocksSight, pathBlocked, resolveMove, wallColliders, waypointsBlocked } from '../src/collision.ts'
import { initialCatalog } from '../src/model.ts'
import { openScene as initialScene } from './open-scene.mjs'
import { edit } from '../backend/actions.ts'
import { explore } from '../backend/sight.ts'

const catalog = initialCatalog()
const board = catalog.maps.find(m => m.id === 'Dungeon')
const read = (obj, objects) => parseWalls(JSON.stringify(obj), board, objects)

test('fog clips collision runs and only exposes a door at its visible midpoint', () => {
  const scene = initialScene(board)
  const door = { id: 'd', version: 1, kind: 'door', open: false, points: [{ x: 100, y: 200 }, { x: 1100, y: 200 }] }
  const fog = { kind: 'fog', open: false, points: [{ x: 350, y: 0 }, { x: 850, y: 500 }] }
  Object.assign(scene, { dynamic: false, fogEnabled: true, allowPlayerDoors: true, marks: [door, fog] })
  const { player } = explore(scene, board, false)
  assert.equal(player.doors, undefined)
  assert.equal(player.colliders.length, 2)
  assert.equal(player.surfaces, 'ww')
  assert.ok(player.colliders[0][2] < 350 && player.colliders[1][0] > 850)
  assert.throws(() => edit(scene, board, catalog, false, { op: 'toggleDoor', id: 'd' }, () => false),
    { code: 'PERMISSION_DENIED' })
  fog.points[1].x = 500
  assert.deepEqual(explore(scene, board, false).player.doors,
    [{ id: 'd', version: 1, open: false, center: { x: 600, y: 200 } }])
  assert.equal(explore(scene, board, false).player.surfaces, 'dd')
  door.open = true
  const open = explore(scene, board, false).player
  assert.equal(open.colliders, undefined)
  assert.equal(open.openDoors.length, 2)
  assert.ok(open.openDoors[0][2] < 350 && open.openDoors[1][0] > 500)
  scene.allowPlayerDoors = false
  assert.equal(explore(scene, board, false).player.openDoors, undefined)
})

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

test('wall, door and window blocking rules separate sight from movement', () => {
  assert.equal(blocksSight({ kind: 'wall', open: false }), true)
  assert.equal(blocksMovement({ kind: 'wall', open: false }), true)
  assert.equal(blocksSight({ kind: 'wall', open: true }), false)
  assert.equal(blocksMovement({ kind: 'wall', open: true }), false)

  assert.equal(blocksSight({ kind: 'door', open: false }), true)
  assert.equal(blocksMovement({ kind: 'door', open: false }), true)
  assert.equal(blocksSight({ kind: 'door', open: true }), false)
  assert.equal(blocksMovement({ kind: 'door', open: true }), false)

  assert.equal(blocksSight({ kind: 'window', open: false }), true)
  assert.equal(blocksMovement({ kind: 'window', open: false }), true)
  assert.equal(blocksSight({ kind: 'window', open: true }), false)
  assert.equal(blocksMovement({ kind: 'window', open: true }), true)
})

test('a token on a newly closed door can leave either side but cannot enter the line as a waypoint', () => {
  const wall = [[500, 100, 500, 900]]
  const on = { x: 500, y: 400 }, left = { x: 450, y: 400 }, right = { x: 550, y: 400 }
  for (const target of [left, right]) {
    assert.deepEqual(resolveMove(on, target, wall, board).point, target)
    assert.equal(pathBlocked(on, target, wall), false)
    assert.equal(pathBlocked(target, on, wall), true)
  }
  assert.equal(waypointsBlocked([left, on, right], wall), true)
  assert.equal(pathBlocked({ x: 499.9999999, y: 400 }, on, wall), true)
})

test('resolveMove stops on head-on wall hits and slides smoothly along diagonals', () => {
  const wall = [[500, 100, 500, 900]]
  const headOn = resolveMove({ x: 450, y: 500 }, { x: 550, y: 500 }, wall, board, true)
  assert.equal(headOn.blocked, true)
  assert.ok(headOn.point.x < 500)
  assert.equal(pathBlocked({ x: 450, y: 500 }, headOn.point, wall), false)

  const diag = resolveMove({ x: 480, y: 400 }, { x: 540, y: 480 }, wall, board, true)
  assert.equal(diag.blocked, true)
  assert.ok(diag.point.x < 500)
  assert.ok(diag.point.y > 440)
  assert.equal(pathBlocked({ x: 480, y: 400 }, diag.point, wall), false)
})

test('wall collision blocks GM by default, allows GM Alt bypass, supports waypoints and blocks open windows', () => {
  const scene = initialScene(board)
  // Place a vertical wall from y=200 to y=800 at x=660 (p0 starts at x=608, y=480)
  edit(scene, board, catalog, true, {
    op: 'walls',
    replace: false,
    items: [
      { kind: 'wall', open: false, points: [{ x: 660, y: 200 }, { x: 660, y: 800 }] },
      { kind: 'window', open: true, points: [{ x: 550, y: 200 }, { x: 550, y: 800 }] },
    ],
  }, () => false)
  const p0 = () => scene.pieces.find(p => p.id === 'p0')

  // GM blocked by closed wall without bypassWalls
  assert.throws(
    () => edit(scene, board, catalog, true, {
      op: 'batch',
      items: [{ id: 'p0', version: p0().version, patch: { x: 700, y: 480 } }],
    }, () => false),
    { code: 'BLOCKED_BY_WALL' },
  )
  // Player blocked even if forging bypassWalls: true
  assert.throws(
    () => edit(scene, board, catalog, false, {
      op: 'batch',
      bypassWalls: true,
      items: [{ id: 'p0', version: p0().version, patch: { x: 700, y: 480 } }],
    }, () => false),
    { code: 'BLOCKED_BY_WALL' },
  )
  // Open window still blocks movement while allowing sight
  assert.throws(
    () => edit(scene, board, catalog, false, {
      op: 'batch',
      items: [{ id: 'p0', version: p0().version, patch: { x: 500, y: 480 } }],
    }, () => false),
    { code: 'BLOCKED_BY_WALL' },
  )
  // Waypoints around the top of the wall (y=150) succeed for non-GM
  edit(scene, board, catalog, false, {
    op: 'batch',
    items: [{
      id: 'p0',
      version: p0().version,
      patch: { x: 700, y: 480 },
      path: [{ x: 608, y: 150 }, { x: 700, y: 150 }],
    }],
  }, () => false)
  assert.equal(p0().x, 700)

  // GM with Alt (bypassWalls: true) can cross directly back through the wall
  edit(scene, board, catalog, true, {
    op: 'batch',
    bypassWalls: true,
    items: [{ id: 'p0', version: p0().version, patch: { x: 608, y: 480 } }],
  }, () => false)
  assert.equal(p0().x, 608)
  assert.equal(wallColliders(scene.marks).length, 2)
})

test('Alt bypass only applies to the indicated GM path segments', () => {
  const scene = initialScene(board)
  const p = scene.pieces.find(p => p.id === 'p0')
  scene.marks = [660, 760].map(x => ({ kind: 'wall', open: false, points: [{ x, y: 0 }, { x, y: 1024 }] }))
  const move = (gm, x) => edit(scene, board, catalog, gm, {
    op: 'batch', items: [{ id: p.id, version: p.version, path: [{ x: 700, y: 480 }],
      bypassSegments: [0], patch: { x, y: 480 } }],
  }, () => false)
  assert.throws(() => move(false, 730), { code: 'BLOCKED_BY_WALL' })
  assert.throws(() => move(true, 800), { code: 'BLOCKED_BY_WALL' })
  move(true, 730)
  assert.equal(p.x, 730)
})

test('door toggle permission defaults off, projects only visible doors, and unlocks both vision and movement', () => {
  const scene = initialScene(board)
  scene.fogEnabled = true
  scene.dynamic = true
  // Visible door at x=680 right in front of p0 (608, 480); hidden door behind a full wall at x=1200
  edit(scene, board, catalog, true, {
    op: 'walls',
    replace: false,
    items: [
      { kind: 'wall', open: false, points: [{ x: 680, y: 0 }, { x: 680, y: 420 }] },
      { kind: 'door', open: false, points: [{ x: 680, y: 420 }, { x: 680, y: 540 }] },
      { kind: 'wall', open: false, points: [{ x: 680, y: 540 }, { x: 680, y: 1024 }] },
      { kind: 'door', open: false, points: [{ x: 1200, y: 420 }, { x: 1200, y: 540 }] },
    ],
  }, () => false)
  const [visibleDoor, hiddenDoor] = scene.marks.filter(m => m.kind === 'door')

  // Default: allowPlayerDoors is off -> player sees no doors, cannot toggle or change policy
  assert.equal(explore(scene, board, false).player.doors, undefined)
  assert.throws(() => edit(scene, board, catalog, false, { op: 'doorPolicy', allowPlayerDoors: true }, () => false),
    { code: 'PERMISSION_DENIED' })
  assert.throws(() => edit(scene, board, catalog, false, { op: 'toggleDoor', id: visibleDoor.id, version: visibleDoor.version }, () => false),
    { code: 'PERMISSION_DENIED' })

  // Closed door blocks both vision (p3 at x=928) and movement across x=680
  assert.equal(explore(scene, board, false).player.pieces.some(p => p.id === 'p3'), false)
  const p0 = () => scene.pieces.find(p => p.id === 'p0')
  assert.throws(() => edit(scene, board, catalog, false, {
    op: 'batch',
    items: [{ id: 'p0', version: p0().version, patch: { x: 740, y: 480 } }],
  }, () => false), { code: 'BLOCKED_BY_WALL' })

  // GM enables allowPlayerDoors -> only the visible door is projected, never the hidden door behind fog
  edit(scene, board, catalog, true, { op: 'doorPolicy', allowPlayerDoors: true }, () => false)
  const projected = explore(scene, board, false).player
  assert.deepEqual(projected.doors.map(d => d.id), [visibleDoor.id])
  assert.equal(projected.colliders.some(seg => seg[0] === 1200), false)

  // Non-GM still cannot toggle hidden door even with its ID
  assert.throws(() => edit(scene, board, catalog, false, { op: 'toggleDoor', id: hiddenDoor.id, version: hiddenDoor.version }, () => false),
    { code: 'PERMISSION_DENIED' })

  // Non-GM opens the visible door -> both vision and movement through the doorway are now allowed
  edit(scene, board, catalog, false, { op: 'toggleDoor', id: visibleDoor.id, version: visibleDoor.version }, () => false)
  assert.equal(visibleDoor.open, true)
  assert.equal(explore(scene, board, false).player.pieces.some(p => p.id === 'p3'), true)
  edit(scene, board, catalog, false, {
    op: 'batch',
    items: [{ id: 'p0', version: p0().version, patch: { x: 740, y: 480 } }],
  }, () => false)
  assert.equal(p0().x, 740)
})
