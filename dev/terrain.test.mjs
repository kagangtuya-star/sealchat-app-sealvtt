import test from 'node:test'
import assert from 'node:assert/strict'
import { initialCatalog, initialScene } from '../src/model.ts'
import { absoluteRoute, decodeHeights, encodeHeights, groundHeight, heights, terrainGrid } from '../src/terrain.ts'
import { edit } from '../backend/actions.ts'
import { explore } from '../backend/sight.ts'
import { packScene, unpackScene } from '../src/geometry.ts'
import { terrainMesh, terrainPoint, wallProjector, wallRuns } from '../src/terrainMesh.ts'
import { anchorAt, fitZoom, projection, poses, stepMotion } from '../src/projection.ts'
import { brushCells, brushValue, defaultBrush, selectRegion, terrainStroke } from '../src/terrainBrush.ts'

const catalog = initialCatalog(), board = catalog.maps.find(m => m.id === 'Dungeon')
const base = terrainGrid(board, board.grid)
const terrain = { ...base, data: '!b4:4' }

test('height runs, literal cells and cut corners round-trip with bounded expansion', () => {
  for (const cells of [new Uint8Array(100000), Uint8Array.from({ length: 400 }, (_, i) => i % 32),
    Uint8Array.of(0, 34, 65, 104, 159, 159, 159, 0)]) {
    assert.deepEqual(decodeHeights(encodeHeights(cells), cells.length), cells)
  }
  for (const data of ['!zzzz:4', '!0:4', '!b4:4x', '+54', '!b4:+10', '2', '!b4:z', '!b4:', '!b4:+']) {
    assert.equal(decodeHeights(data, 400), undefined)
  }
})

test('terrain is GM-only, versioned, and keeps its original lattice after grid changes', () => {
  const scene = initialScene(board)
  const write = (t, gm = true) => edit(scene, board, catalog, gm, { op: 'terrain', terrain: t }, () => false)
  assert.throws(() => write(terrain, false), { code: 'PERMISSION_DENIED' })
  assert.throws(() => write({ ...terrain, data: '!ffff:2' }), { code: 'INVALID_PARAMS' })
  assert.throws(() => write({ ...terrain, color: 'red' }), { code: 'INVALID_PARAMS' })
  for (const patternScale of [49, 201, 100.5, '100', null])
    assert.throws(() => write({ ...terrain, patternScale }), { code: 'INVALID_PARAMS' })
  write(terrain)
  assert.equal(scene.terrain.patternScale, 100)
  assert.throws(() => write(terrain), { code: 'REVISION_CONFLICT' })
  scene.grid = { ...scene.grid, size: 32, x: 7 }
  write({ ...scene.terrain, material: 'wood', patternScale: 180 })
  assert.equal(unpackScene(packScene(scene)).terrain.patternScale, 180)
  assert.equal(groundHeight(unpackScene(packScene(scene)).terrain, { x: 32, y: 32 }), 128)
  assert.equal(absoluteRoute(scene.terrain, [{ x: 32, y: 32, elevation: 1 }], scene.grid)[0].elevation, 5)
})

test('manual fog redacts heights, including the previously explored area, without mutating the GM map', () => {
  const scene = initialScene(board)
  scene.terrain = terrain
  scene.dynamic = false
  scene.marks = [{ kind: 'fog', points: [{ x: 0, y: 0 }, { x: 800, y: 1024 }] }]
  const player = explore(scene, board, false).player
  assert.equal(heights(player.terrain)[0], 0)
  assert.equal(heights(player.terrain)[24], 4)
  assert.equal(heights(terrain)[0], 4)
  scene.marks[0].points[1].x = 1600
  assert.equal(explore(scene, board, false).player.terrain, undefined)
  scene.fogEnabled = false
  assert.deepEqual(explore(scene, board, false).player.terrain, terrain)
})

function field(entries) {
  const cells = new Uint8Array(400)
  for (const [x, y, v] of entries) cells[y * base.cols + x] = v
  return { ...base, data: encodeHeights(cells) }
}

test('one plateau merges to a top and four walls; a neighbouring step emits only the height difference', () => {
  const t = field([[1, 1, 4], [2, 1, 4], [1, 2, 4], [2, 2, 4]])
  const mesh = terrainMesh(t, board)
  assert.equal(mesh.tops.length, 1)
  assert.equal(mesh.sides.length, 4)
  const step = field([[1, 1, 4], [2, 1, 2]])
  const edge = terrainMesh(step, board).sides.filter(e => e.a.x === 128 && e.b.x === 128)
  assert.deepEqual(edge.map(e => [e.low, e.h]), [[64, 128]])
  assert.deepEqual(wallRuns(step, [0, 96, 256, 96]).map(r => r.h), [0, 128, 64, 0])
})

test('editable tops and front faces pick correctly after rotation, including cut corners', () => {
  const p = { x: 96, y: 96 }, t = field([[1, 1, 6]])
  for (let yaw = 0; yaw < 360; yaw += 45) {
    const view = projection({ x: 110, y: 32, z: 1.4, yaw, pitch: 36 })
    const hit = terrainPoint(t, board, view, view.project(p, 192))
    assert.ok(Math.hypot(hit.x - p.x, hit.y - p.y) < 1e-6)
    const side = terrainMesh(t, board).sides.find(s => view.project(s.a).x > view.project(s.b).x + 1)
    const mid = { x: (side.a.x + side.b.x) / 2, y: (side.a.y + side.b.y) / 2 }
    assert.equal(groundHeight(t, terrainPoint(t, board, view, view.project(mid, 90))), 192)
  }
  const cut = field([[1, 1, 36]])
  assert.equal(groundHeight(cut, { x: 80, y: 80 }), 128)
  assert.equal(groundHeight(cut, { x: 120, y: 120 }), 0)
  assert.equal(terrainMesh(cut, board).sides.length, 3)
  assert.deepEqual(wallRuns(cut, [64, 96, 128, 96]).map(r => r.h), [128, 0])
})

test('grid ray agrees with independent mesh intersections across diagonal cuts and cropped borders', () => {
  const t = terrainGrid(board, { ...board.grid, x: 29, y: 15 })
  t.data = encodeHeights(Uint8Array.from({ length: t.cols * t.rows }, (_, i) =>
    i % 3 ? (i % 5) * 32 + 1 + i % 31 : 0))
  const { sides } = terrainMesh(t, board)
  for (const yaw of [0, 45, 90, 131, 180, 225, 270, 315]) {
    const view = projection({ x: 101, y: -47, z: .67, yaw, pitch: yaw % 2 ? 25 : 62 })
    for (let i = 0; i < 120; i++) {
      const screen = view.project({ x: (i * 293.1) % 1800 - 100, y: (i * 179.7) % 1200 - 100 }, i % 800)
      let expected = view.unproject(screen), best = 0
      for (let height = 32; height <= 992; height += 32) {
        const p = view.unproject(screen, height)
        if (p.x >= 0 && p.y >= 0 && p.x < board.width && p.y < board.height && groundHeight(t, p) === height) {
          expected = p
          best = height
        }
      }
      for (const side of sides) {
        const a = view.project(side.a), b = view.project(side.b)
        if (a.x - b.x < 1e-6 || screen.x > a.x || screen.x < b.x) continue
        const k = (screen.x - a.x) / (b.x - a.x)
        const height = (a.y + (b.y - a.y) * k - screen.y) / (view.z * view.lift)
        if (height > best && height >= side.low && height <= side.h) {
          best = height
          expected = view.unproject(screen, height)
        }
      }
      const hit = terrainPoint(t, board, view, screen)
      assert.ok(Math.hypot(expected.x - hit.x, expected.y - hit.y) < .001, `yaw ${yaw}, sample ${i}`)
    }
  }
})

test('wall runs are reused only for the same authorized surfaces and geometry', () => {
  const project = wallProjector(), source = [{ segment: [0, 96, 256, 96], code: 'w' }]
  const t = field([[1, 1, 4]])
  const runs = project(source, t, board)
  assert.deepEqual(runs.map(r => r.h), [0, 128, 0])
  assert.equal(project(source, { ...t, material: 'brick' }, board), runs)
  assert.deepEqual(project([], t, board), [])
  assert.deepEqual(project(source, terrain, board).map(r => r.h), [128])
})

test('ground lift is not subject to the flying token screen cap', () => {
  const scene = initialScene(board), t = { ...scene.pieces[0], x: 96, y: 96, elevation: 1 }
  scene.terrain = terrain
  scene.pieces = [t]
  const cam = { x: 0, y: 0, z: 5, yaw: 0, pitch: 30 }
  const [pose] = poses({ scene, board, gm: true }, { live: { moving: [] }, drag: {}, committing: {} }, scene.grid, cam)
  assert.deepEqual(pose.ground, projection(cam).project(t, 128))
  assert.equal(pose.ground.y - pose.foot.y, 160)
})

test('step motion eases the visible pose only, reverses continuously, and resets on teleport or disappearance', () => {
  const scene = initialScene(board)
  scene.terrain = field([[1, 1, 4]])
  const cam = { x: 0, y: 0, z: 1, yaw: 0, pitch: 30 }, view = projection(cam)
  const pose = x => {
    scene.pieces = [{ ...scene.pieces[0], x, y: 96, elevation: 0 }]
    return poses({ scene, board, gm: true }, { live: { moving: [] }, drag: {}, committing: {} }, scene.grid, cam)
  }
  const low = pose(32), high = pose(96), far = pose(672), motion = stepMotion()
  motion.move(low, high, 64, 0)
  const [p] = motion.sample(high, view, 67.5)
  assert.equal(p.base, 128)
  assert.ok(Math.abs(p.foot.y - view.project(p.t, 64).y) < 1e-6)
  assert.equal(p.foot, p.ground)
  motion.move(high, low, 64, 67.5)
  assert.equal(motion.sample(low, view, 67.5)[0].foot.y, p.foot.y)
  assert.equal(motion.sample(low, view, 210), low)
  motion.move(far, high, 64, 250)
  assert.equal(motion.active(), false)
  motion.move(high, low, 64, 280)
  motion.move(low, [], 64, 285)
  assert.equal(motion.active(), false)
})

test('fit includes the top of an edge cliff in every orientation', () => {
  const t = { ...terrain, data: '!b4:v' }, middle = { x: 300, y: 180 }
  for (let yaw = 0; yaw < 360; yaw += 45) {
    const cam = { x: 0, y: 0, z: 1, yaw, pitch: 25 }
    cam.z = fitZoom(cam, board, middle, t)
    Object.assign(cam, anchorAt(cam, { x: board.width / 2, y: board.height / 2 }, middle))
    const view = projection(cam)
    for (const tile of terrainMesh(t, board).tops)
      for (const p of tile.points) assert.ok(view.project(p, tile.h).y >= 0)
  }
})

test('brush interpolates gaps, uses the original height once and does not wrap at the edge', () => {
  const paint = terrainStroke(base, 0, 'terrain', { ...defaultBrush(), width: 3, action: 'raise' })
  paint(0)
  paint(5)
  const t = paint(0)
  assert.deepEqual([...heights(t).slice(0, 8)], [2, 2, 2, 2, 2, 2, 2, 0])
  assert.equal(heights(t)[24], 0)
  assert.equal(heights(t)[25], 2)
  assert.equal(heights(base)[0], 0)
})

test('hover footprint and heights match a single stroke on a clipped corner', () => {
  const t = field([[0, 0, 35], [1, 1, 30]])
  for (const mode of ['terrain', 'terrainErase', 'terrainCut']) {
    const brush = { ...defaultBrush(), width: 5, action: 'raise', corner: 3 }
    const expected = heights(t).slice()
    brushCells(t, 0, mode, brush, i => { expected[i] = brushValue(expected[i], mode, brush) })
    assert.deepEqual(heights(terrainStroke(t, 0, mode, brush)(0)), expected)
    assert.equal(expected[0], mode === 'terrainCut' ? 101 : mode === 'terrain' ? 37 : 0)
    assert.equal(expected[26], mode === 'terrainCut' ? 30 : mode === 'terrain' ? 31 : 0)
  }
})

test('shrinking the stairs preview restores discarded cells and reverses the gradient with drag direction', () => {
  const stairs = terrainStroke(base, 5, 'terrainStairs', { ...defaultBrush(), level: 4 })
  stairs(0)
  assert.deepEqual([...heights(stairs(2)).slice(0, 6)], [0, 0, 4, 3, 2, 1])
})

test('wand stops at walls and auto detection leaves enclosed rooms untouched', () => {
  const t = { ...base, cols: 3, rows: 3 }
  const colors = new Uint8ClampedArray(36).fill(12)
  const walls = [[64, 64, 128, 64], [128, 64, 128, 128], [128, 128, 64, 128], [64, 128, 64, 64]]
  assert.deepEqual(selectRegion(t, colors, walls, 30, 4), [4])
  assert.equal(selectRegion(t, colors, walls, 30).length, 8)
  colors[2] = 90
  assert.equal(selectRegion(t, colors, walls, 30).length, 7)
})
