import test from 'node:test'
import assert from 'node:assert/strict'
import { defaultBackdrop, initialCatalog, initialScene, maskSize, piece } from '../src/model.ts'
import { anchorAt, bodyOffset, fitZoom, poses, projection, visibleAt, viewAngles, defaultView } from '../src/projection.ts'
import { changePiece, edit } from '../backend/actions.ts'
import { packScene, unpackScene } from '../src/geometry.ts'
import { visibleWallRuns } from '../src/collision.ts'
import { editTemplate, publicTemplate } from '../backend/templates.ts'
import { explore } from '../backend/sight.ts'
import { coneRim, spatialDistance, isVolume, volumeOffset, volumeTest } from '../src/spatial.ts'

const board = initialCatalog().maps.find(m => m.id === 'Dungeon')
const cam = { x: -237.2, y: 131, z: 1.6, yaw: 45, pitch: 35 }
const approx = (p, q) => assert.ok(Math.hypot(p.x - q.x, p.y - q.y) < 1e-7)
test('a spatial ruler sums sloped segments before rounding, using signed and unclipped heights', () => {
  const points = [{ x: 0, y: 0, elevation: -2 }, { x: 192, y: 0, elevation: 2 }, { x: 192, y: 256, elevation: -1 }]
  for (const type of ['square', 'hexHorizontal', 'hexVertical', 'none']) {
    const grid = { size: 64, distance: 5, type }
    assert.deepEqual(spatialDistance(points, grid), { horizontal: 35, total: 50, delta: 5 })
    assert.equal(spatialDistance([{ x: 0, y: 0, elevation: 100 }, { x: 0, y: 0, elevation: -100 }], grid).total, 1000)
  }
})

test('volume previews account for rotation, signed height, hollow centres and hidden pieces', () => {
  const inside = (kind, params = {}) => volumeTest({
    kind, points: [{ x: 0, y: 0 }, { x: 100, y: 0 }], width: 4, ...params,
  }, { size: 10 })
  const sphere = inside('circle', { elevation: 50 })
  assert.equal(sphere({ x: 60, y: 0, elevation: 42 }), true)
  assert.equal(sphere({ x: 60, y: 0, elevation: 41.99 }), false)
  assert.equal(sphere({ x: 60, y: 0, elevation: 50, hidden: true }), false)
  const cone = inside('cone')
  assert.equal(cone({ x: 80, y: 0, elevation: 4 }), true)
  assert.equal(cone({ x: 80, y: 30, elevation: 4 }), false)
  assert.equal(cone({ x: 87, y: 0 }), false)
  const ring = inside('ring', { elevation: -2, thickness: 2 })
  assert.equal(ring({ x: 64, y: 0 }), false)
  assert.equal(ring({ x: 65, y: 0 }), true)
  assert.equal(ring({ x: 65, y: 0, elevation: .1 }), false)
  const beam = inside('beam', { rotation: 90 })
  assert.equal(beam({ x: 62, y: 45 }), true)
  assert.equal(beam({ x: 63, y: 45 }), false)
  const box = inside('rect', { points: [{ x: 100, y: 50 }, { x: 0, y: 0 }], rotation: 90 })
  assert.equal(box({ x: 30, y: 70 }), true)
  assert.equal(box({ x: 10, y: 25 }), false)
})

test('the projected cone shares both 60 degree ground edges at all camera bearings', () => {
  const a = { x: 210, y: 210 }, b = { x: 310, y: 210 }
  for (let yaw = 0; yaw < 360; yaw += 45) {
    const view = projection({ ...cam, yaw })
    const rim = coneRim(a, b, view)
    const x = 210 + 50 * Math.sqrt(3)
    approx(rim[0], view.project({ x, y: 260 }))
    approx(rim[20], view.project({ x, y: 160 }))
    approx(rim[10], view.project({ x, y: 210 }, 50))
    assert.ok(rim.every(p => Number.isFinite(p.x + p.y)))
    const mark = { kind: 'circle', template: true, elevation: 100 }
    assert.equal(volumeOffset(mark, view, 64), -160)
    assert.equal(isVolume({ ...mark, volume: false }, view), false)
    assert.equal(isVolume({ ...mark, template: false }, view), false)
    assert.equal(isVolume(mark, projection({ ...cam, pitch: 90 })), false)
  }
})

test('transient wall runs never bridge an obscured gap or retain an isolated sample', () => {
  const runs = []
  visibleWallRuns({ x: 0, y: 20 }, { x: 10, y: 20 }, 3,
    p => p.x < 3 || p.x === 5 || p.x > 7, segment => runs.push(segment))
  assert.deepEqual(runs, [[0, 20, 2, 20], [8, 20, 10, 20]])
})

test('only the GM can publish validated background layers and stale updates do not overwrite them', () => {
  const scene = initialScene(board)
  const bg = { ...defaultBackdrop(), near: 'https://example.org/api/v1/attachment/clouds' }
  const save = (backdrop, gm = true) => edit(scene, board, initialCatalog(), gm, { op: 'backdrop', backdrop }, () => false)
  assert.throws(() => save(bg, false), { code: 'PERMISSION_DENIED' })
  for (const patch of [{ far: 'Dungeon' }, { near: 'https://example.org/bg.png' }, { dim: NaN }, { parallax: 2 }, { nearOpacity: -1 }])
    assert.throws(() => save({ ...bg, ...patch }), { code: 'INVALID_PARAMS' })
  save(bg)
  assert.throws(() => save(bg), { code: 'REVISION_CONFLICT' })
  const result = explore(unpackScene(packScene(scene)), board, false).player
  assert.deepEqual(result.backdrop, { ...bg, version: 1 })
  save({ ...result.backdrop, far: '', near: '' })
  assert.equal(scene.backdrop.near, '')
})

test('miniatures turn with their base, stay pickable side-on and tilt around the foot', () => {
  const scene = initialScene(board), token = scene.pieces[0]
  const over = { drag: {}, committing: {}, live: { moving: [] } }
  const pose = camera => poses({ board, scene, gm: true }, over, scene.grid, camera).find(p => p.t.id === token.id)
  for (const tilt of [-181, 181, '20', null, Infinity])
    assert.throws(() => changePiece(token, { tilt }, false, board), { code: 'INVALID_PARAMS' })
  const foot = pose(cam).foot
  for (const rotation of [0, 45, 90, 135, 180, 270, 315]) {
    for (const tilt of [-180, -120, -90, -30, 0, 30, 90, 120, 180]) {
      scene.pieces[0] = changePiece(token, { tilt, rotation }, false, board)
      const p = pose(cam)
      approx(p.foot, foot)
      if (Math.abs(tilt) === 180) approx(p.center, { x: foot.x, y: foot.y + p.lift })
      if (rotation === 45 && Math.abs(tilt) === 120) assert.ok(p.center.y > foot.y)
      approx(bodyOffset(p.center, p), { x: 0, y: 0 })
      if (p.lean) {
        const { a, b, det } = p.lean
        assert.ok(Math.abs(det) > .11)
        approx(bodyOffset({ x: p.center.x + a * 10, y: p.center.y + b * 10 }, p), { x: 10, y: 0 })
      }
      if (!tilt) for (let yaw = 0; yaw < 360; yaw += 45) {
        const upright = pose({ ...cam, yaw })
        const angle = (yaw + rotation) * Math.PI / 180
        const { a, b } = upright.lean || { a: 1, b: 0 }
        assert.ok(Math.abs(a) >= .34)
        assert.ok(Math.abs(Math.abs(a) - Math.max(.34, Math.abs(Math.cos(angle)))) < 1e-7)
        assert.ok(Math.abs(b - Math.sin(angle) * projection(cam).squash) < 1e-7)
        if ((yaw + rotation) % 360 === 180) assert.ok(a < -.99)
        approx(upright.center, upright.body)
        approx(bodyOffset({ x: upright.body.x + 18 * a, y: upright.body.y + 18 * b - 7 }, upright), { x: 18, y: -7 })
      }
      assert.equal(pose({ ...cam, pitch: 90 }).lean, undefined)
    }
  }
})

test('solid bases are the default and switching style does not alter projection', () => {
  assert.equal(defaultView().lightBase, false)
  const solid = projection(cam), light = projection({ ...cam, lightBase: true })
  assert.equal(solid.lightBase, false)
  assert.equal(light.lightBase, true)
  assert.deepEqual(solid.matrix, light.matrix)
})

test('altitude moves only the displayed piece, not its light, wall collision or ground anchor', () => {
  const scene = initialScene(board)
  const t = scene.pieces[0]
  const before = explore(scene, board, false)
  for (const elevation of [-101, 101, '1', null, Infinity])
    assert.throws(() => changePiece(t, { elevation }, false, board), { code: 'INVALID_PARAMS' })
  scene.pieces[0] = changePiece(t, { elevation: 1.5 }, false, board)
  const after = explore(scene, board, false, before)
  assert.equal(after.mask, before.mask)
  assert.deepEqual(after.player.colliders, before.player.colliders)
  assert.equal(after.player.pieces.find(p => p.id === t.id).elevation, 1.5)
  const over = { drag: {}, committing: {}, live: { moving: [] } }
  const pose = camera => poses({ board, scene, gm: true }, over, scene.grid, camera).find(p => p.t.id === t.id)
  const raised = pose(cam)
  approx(raised.ground, projection(cam).project(t))
  approx(raised.foot, projection(cam).project(t, 1.5 * scene.grid.size))
  assert.ok(raised.shadow < raised.radius)
  approx(pose({ ...cam, pitch: 90, yaw: 0 }).body, { x: cam.x + cam.z * t.x, y: cam.y + cam.z * t.y })
  scene.pieces[0].elevation = -100
  assert.equal(pose(cam).foot.y - raised.ground.y, 160)
  scene.pieces[0].hidden = true
  assert.ok(!explore(scene, board, false).player.pieces.some(p => p.id === t.id))
})

test('all camera directions invert CSS coordinates; fit and zoom keep their anchors', () => {
  const mid = { x: 193, y: 401 }
  const center = { x: board.width / 2, y: board.height / 2 }
  for (const pitch of [25, 35, 45, 70, 90]) for (let yaw = 0; yaw < 360; yaw += 45) {
    const camera = { ...cam, yaw, pitch }
    const view = projection(camera)
    for (const point of [center, { x: 0, y: 0 }, { x: 1530.2, y: 1001 }, { x: -23, y: 385 }])
      approx(view.unproject(view.project(point)), point)
    const target = view.unproject(mid)
    camera.z = fitZoom(camera, board, mid)
    Object.assign(camera, anchorAt(camera, center, mid))
    const box = projection(camera).bounds(board)
    assert.ok(box.x >= -1e-7 && box.y >= -1e-7)
    approx(projection(camera).project(center), mid)
    camera.z *= 2.5
    Object.assign(camera, anchorAt(camera, target, mid))
    approx(projection(camera).project(target), mid)
  }
  assert.deepEqual(viewAngles({ ...defaultView(), mode: 'isometric', turn: 3 }, true), { yaw: 0, pitch: 90 })
})

test('piece anchors and order follow the live pose, with explicit layers taking precedence', () => {
  const scene = initialScene(board)
  const over = { drag: {}, committing: {}, live: { moving: [] } }
  const state = { board, scene, gm: true }
  const [a, b, c] = scene.pieces
  scene.pieces = [a, b, c]
  a.layer = 1
  b.standee = 'token'
  over.live.moving = [{ id: b.id, point: { x: 1400, y: 900 } }]
  const layout = () => poses(state, over, scene.grid, cam)
  assert.deepEqual(layout().map(p => p.t.id), [c.id, b.id, a.id])
  const { body, foot, height } = layout()[1]
  approx(foot, projection(cam).project(over.live.moving[0].point))
  assert.ok(body.y + height < foot.y)
  over.committing[b.id] = { x: 1, y: 1, version: 2 }
  over.drag[b.id] = { x: 3, y: 4 }
  assert.equal(layout()[0].t.x, 3)
  assert.equal(layout()[0].t.id, b.id)
  assert.deepEqual(poses(state, over, scene.grid, { ...cam, pitch: 90, yaw: 0 }).map(p => p.t.id), [b.id, c.id, a.id])
})

test('transient masking hides the entire standee for players and preview, using refined edges', () => {
  const { step, cols, rows } = maskSize(board)
  const mask = '1'.repeat(rows * cols), edge = '000' + (2 << 8).toString(36).padStart(4, '0')
  const p = { x: step / 2, y: step / 2 }
  assert.equal(visibleAt(board, mask, edge, p), true)
  assert.equal(visibleAt(board, mask, edge, { x: 0, y: 0 }), false)
  const scene = initialScene(board)
  scene.pieces = [{ ...scene.pieces[0], ...p }]
  const over = { drag: {}, committing: {}, live: { moving: [], mask } }
  const count = (gm, preview) => poses({ board, scene, gm, preview }, over, scene.grid, cam).length
  assert.equal(count(false, false), 0)
  assert.equal(count(true, true), 0)
  assert.equal(count(true, false), 1)
  over.live.edges = edge
  assert.equal(count(false, false), 1)
})

test('standee attachments are validated, visible only with their piece, and survive explicit template updates', () => {
  const catalog = initialCatalog()
  const scene = initialScene(board)
  const t = scene.pieces[0]
  const art = 'https://example.org/api/v1/attachment/standee_1'
  for (const standee of ['data:image/png;base64,AA', 'https://example.org/photo.jpg', null])
    assert.throws(() => changePiece(t, { standee }, false, board))
  scene.pieces[0] = changePiece(t, { standee: art, hidden: true }, true, board)
  assert.ok(!JSON.stringify(explore(scene, board, false).player).includes(art))
  const a = catalog.assets[0]
  a.portrait = art
  assert.equal(publicTemplate(a).portrait, undefined)
  editTemplate(catalog, { ids: [a.id], patch: { standee: 'token' } }, 'gm', true)
  assert.equal(piece('new', a, t).standee, 'token')
  editTemplate(catalog, { ids: [a.id], patch: { standee: null } }, 'gm', true)
  assert.equal(piece('new', a, t).standee, '')
})
