import assert from 'node:assert/strict'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname, resolve } from 'node:path'
import { realpathSync } from 'node:fs'

// Run with the locally built CLI that provides the trusted backend context.
const cli = realpathSync(process.argv[2])
const { startDev } = await import(pathToFileURL(resolve(dirname(cli), 'index.mjs')))
const root = fileURLToPath(new URL('../', import.meta.url))
const host = await startDev(root, { port: 0, static: true })
try {
  const world = host.runtime.worlds.get('W')
  const channel = world.channels.get('C1')
  const instance = world.instances.get('app')
  const sessions = [...host.runtime.clients]
  const rpc = (vc) => {
    const { client } = vc.openApp(instance)
    const call = (op, params = {}) => client.backend.call('vtt', { op, board: 'Dungeon', ...params })
    call.stream = client.realtime
    return call
  }
  const [gm, player, other] = sessions.map(rpc)
  const dungeon = await gm('read')
  assert.equal(dungeon.board.id, 'Dungeon')
  assert.equal(dungeon.scene.pieces.length, 6)
  assert.equal((await player('read')).scene.pieces.length, 5)
  assert.equal((await player('chaseSpeed')).speed, 10)
  await player('chaseSpeed', { speed: 0 })
  assert.equal((await player('chaseSpeed')).speed, 0)
  assert.equal((await gm('chaseSpeed')).speed, 10)
  await assert.rejects(player('chaseSpeed', { speed: 21 }), { code: 'INVALID_PARAMS' })
  assert.equal((await gm('read')).revision, dungeon.revision)
  // The scenarios below build their own walls and lighting on an open board.
  await gm('lighting', { fogEnabled: false, dark: false })
  for (const { id, version } of dungeon.scene.marks) await gm('draw', { id, version, remove: true })
  await gm('switch', { id: 'Dungeon' })
  const players = [gm, player]
  for (let i = 2; i < 12; i++) players.push(rpc(channel.connect({ userId: `user${i}`, role: 'member' })))
  const edit = (p, patch) => gm('batch', { items: [{ id: p.id, version: p.version, patch }] })
  const token = async (id) => (await gm('read')).scene.pieces.find((p) => p.id === id)
  const order = async (action, params = {}) => gm('battle', { action, ...params })
  const draw = (kind, x, y, x2, y2) =>
    gm('draw', {
      mark: {
        kind,
        color: '#ffffff',
        width: 3,
        points: [
          { x, y },
          { x: x2, y: y2 },
        ],
      },
    })
  const denied = (e) => e.code === 'PERMISSION_DENIED'
  assert.equal((await gm('read')).gm, true)
  assert.equal((await player('read', { gm: true, preview: false })).gm, false)
  const side = rpc(world.channels.get('C2').connect({ userId: 'bob' }))
  world.setChannelManager('bob', 'C1', true)
  await host.runtime.scheduler.flush()
  const promoted = await player('read')
  assert.equal(promoted.gm, true)
  assert.equal(promoted.libraryManager, false)
  assert.equal((await side('read')).gm, false)
  await assert.rejects(player('template', { id: 'Dungeon' }), denied)
  await player('switch', { id: 'Dungeon' })
  world.setChannelManager('bob', 'C1', false)
  world.setRole('bob', 'admin')
  await host.runtime.scheduler.flush()
  assert.equal((await side('read')).libraryManager, true)
  world.setRole('bob', 'member')
  await host.runtime.scheduler.flush()
  assert.equal((await player('read')).gm, false)
  await assert.rejects(other('spawn', { asset: 'Wizard', x: 20, y: 30 }), denied)
  await assert.rejects(player('readBad', { gm: true }), denied)
  await assert.rejects(player('switch', { id: 'Grass' }), denied)
  await assert.rejects(player('draw', { mark: { kind: 'wall' } }), denied)
  const backdrop = { far: 'Wood', near: 'Water', nearOpacity: .35, dim: .55, parallax: .45, version: 0 }
  await assert.rejects(player('backdrop', { backdrop }), denied)
  await gm('backdrop', { backdrop })
  assert.deepEqual((await player('read')).scene.backdrop, { ...backdrop, version: 1 })
  await assert.rejects(gm('backdrop', { backdrop }), { code: 'REVISION_CONFLICT' })
  const chain = {
    replace: false,
    items: [10, 20].map(x => ({ kind: 'wall', open: false, points: [{ x, y: 10 }, { x: x + 10, y: 10 }] })),
  }
  await assert.rejects(player('walls', chain), denied)
  const prior = await gm('read')
  await gm('walls', chain)
  const added = await gm('read')
  assert.equal(added.scene.marks.length, prior.scene.marks.length + 2)
  assert.equal((await player('read')).scene.marks.some(m => m.kind === 'wall'), false)
  await assert.rejects(gm('walls', { ...chain, replace: true, revision: prior.revision }),
    e => e.code === 'REVISION_CONFLICT')
  await gm('walls', { replace: true, items: chain.items.slice(0, 1), revision: added.revision })
  assert.equal((await gm('read')).scene.marks.filter(m => m.kind === 'wall').length, 1)
  await gm('undo')
  assert.deepEqual((await gm('read')).scene.marks, added.scene.marks)
  const batchWalls = { layer: 'wall', change: { kind: 'window' },
    items: added.scene.marks.slice(-2).map(({ id, version }) => ({ id, version })) }
  await assert.rejects(player('batchMarks', batchWalls), denied)
  const joint = { x: 20, y: 10 }, point = { x: 20, y: 30 }
  await gm('batchMarks', { ...batchWalls, change: { joint, point } })
  const connected = (await gm('read')).scene.marks.slice(-2)
  assert.deepEqual(connected[0].points[1], point)
  assert.deepEqual(connected[1].points[0], point)
  await gm('undo')
  assert.deepEqual((await gm('read')).scene.marks, added.scene.marks)
  await gm('batchMarks', batchWalls)
  const windows = (await gm('read')).scene.marks
  assert.ok(windows.slice(-2).every(m => m.kind === 'window'))
  await gm('undo')
  assert.deepEqual((await gm('read')).scene.marks, added.scene.marks)
  await gm('redo')
  assert.deepEqual((await gm('read')).scene.marks, windows)
  await gm('undo')
  await gm('batchMarks', { ...batchWalls, items: batchWalls.items.slice(0, 1), change: { remove: true } })
  await gm('undo')
  assert.deepEqual((await gm('read')).scene.marks, added.scene.marks)
  await gm('undo')
  assert.deepEqual((await gm('read')).scene.marks, prior.scene.marks)
  await gm('walls', { replace: false, items: [10, 23, 36].map(x => ({
    kind: 'wall', open: false, points: [{ x, y: 10 }, { x: x + 10, y: 10 }],
  })) })
  const beforeRepair = await gm('read')
  const ids = beforeRepair.scene.marks.slice(-3).map(m => m.id)
  const repair = { revision: beforeRepair.revision, limit: 3, tees: true, keys: ids.slice(1).map((id, i) =>
    ids[i] < id ? `${ids[i]}:1/${id}:0` : `${id}:0/${ids[i]}:1`) }
  await assert.rejects(player('repairWalls', repair), denied)
  await gm('repairWalls', repair)
  const repaired = (await gm('read')).scene.marks
  assert.deepEqual(repaired.at(-2).points, [{ x: 21.5, y: 10 }, { x: 34.5, y: 10 }])
  await assert.rejects(gm('repairWalls', repair), e => e.code === 'REVISION_CONFLICT')
  await gm('undo')
  assert.deepEqual((await gm('read')).scene.marks, beforeRepair.scene.marks)
  await gm('redo')
  assert.deepEqual((await gm('read')).scene.marks, repaired)
  await gm('undo')
  await gm('undo')
  const note = {
    kind: 'note', text: '第一行\n  第二行', fontSize: 32, color: '#ffcc33', width: 4,
    points: [{ x: 180, y: 180 }, { x: 180, y: 180 }],
  }
  const { id: noteId } = await player('draw', { mark: note })
  const readNote = async () => (await gm('read')).scene.marks.find(m => m.id === noteId)
  assert.equal((await readNote()).text, note.text)
  await player('draw', { id: noteId, version: 1, mark: { ...note, rotation: 37.5, fontSize: 48 } })
  assert.equal((await readNote()).rotation, 37.5)
  await player('undo')
  assert.equal((await readNote()).fontSize, 32)
  await player('redo')
  assert.equal((await readNote()).fontSize, 48)
  for (const invalid of [{ rotation: 361 }, { fontSize: 0 }, { text: ' \n' }])
    await assert.rejects(player('draw', { mark: { ...note, ...invalid } }), { code: 'INVALID_PARAMS' })
  await player('draw', { id: noteId, version: (await readNote()).version, remove: true })
  const { id: area } = await gm('draw', { mark: {
    kind: 'rect', template: true, elevation: -1.5, thickness: 3, rotation: 25, width: 2, color: '#55aa77', text: ' 火球术 ',
    points: [{ x: 140, y: 160 }, { x: 320, y: 260 }],
  } })
  const shared = (await player('read')).scene.marks.find(m => m.id === area)
  assert.equal(shared.template, true)
  assert.equal(shared.elevation, -1.5)
  assert.equal(shared.thickness, 3)
  for (const invalid of [{ elevation: -101 }, { elevation: '2' }, { thickness: 0 }, { thickness: 101 }])
    await assert.rejects(gm('draw', { id: area, version: 1, mark: { ...shared, ...invalid } }),
      { code: 'INVALID_PARAMS' })
  assert.equal(shared.text, '火球术')
  await assert.rejects(gm('draw', { id: area, version: 1, mark: { ...shared, text: '长'.repeat(33) } }),
    { code: 'INVALID_PARAMS' })
  const { id: plain } = await gm('draw', { mark: { kind: 'rect', width: 2, color: '#55aa77', text: '无效',
    points: [{ x: 140, y: 160 }, { x: 320, y: 260 }] } })
  assert.equal((await gm('read')).scene.marks.find(m => m.id === plain).text, '')
  await gm('draw', { id: plain, version: 1, remove: true })
  await gm('draw', { id: area, version: 1, remove: true })
  const mapFolder = { library: 'maps', name: '遗迹' }
  await assert.rejects(player('createFolder', mapFolder), denied)
  await assert.rejects(other('createFolder', { library: 'assets', name: '只读' }), denied)
  await gm('createFolder', mapFolder)
  await player('createFolder', { library: 'assets', name: '队伍' })
  await assert.rejects(player('createFolder', { library: 'assets', name: ' 队伍 ' }), { code: 'INVALID_PARAMS' })
  assert.deepEqual((await gm('read')).catalog.folders, { maps: ['遗迹'], assets: ['队伍'] })
  assert.deepEqual((await player('read')).catalog.folders, { maps: [], assets: ['队伍'] })
  await assert.rejects(player('folder', { library: 'maps', id: 'Grass', name: '遗迹' }), denied)
  await gm('folder', { library: 'maps', id: 'Grass', name: '遗迹' })
  assert.equal((await gm('read')).catalog.maps.find(m => m.id === 'Grass').folder, '遗迹')
  const items = ['p0', 'p1'].map(id => ({
    id, version: 1, patch: { size: 1.375, effects: ['flame', 'shield'], name: id === 'p0' ? '' : '  ', label: '队伍', ring: 'double', color: '#ff8676' },
  }))
  await assert.rejects(player('batch', { items: [items[0], { ...items[1], version: 2 }] }), { code: 'REVISION_CONFLICT' })
  assert.equal((await token('p0')).size, 1)
  await assert.rejects(edit(await token('p0'), { effects: ['unknown'] }), { code: 'INVALID_PARAMS' })
  assert.equal((await token('p0')).ring, 'none')
  await assert.rejects(edit(await token('p0'), { ring: 'unknown' }), { code: 'INVALID_PARAMS' })
  await player('batch', { items })
  for (const { id } of items) {
    const updated = await token(id)
    assert.equal(updated.size, 1.375)
    assert.equal(updated.name, '')
    assert.equal(updated.ring, 'double')
    assert.equal(updated.color, '#ff8676')
    assert.deepEqual(updated.effects, ['flame', 'shield'])
    assert.equal(updated.label, '队伍')
  }
  await player('undo')
  assert.equal((await token('p1')).size, 1)
  assert.equal((await token('p1')).ring, 'none')
  await order('join', { ids: ['p0', 'p3', 'p4'] })
  const beforeHide = await player('read')
  await edit(await token('p4'), { hidden: true, name: 'secret-unit' })
  world.setChannelManager('bob', 'C1', true)
  await host.runtime.scheduler.flush()
  const privateView = await player('read')
  assert(privateView.scene.pieces.some((t) => t.id === 'p4'))
  world.setChannelManager('bob', 'C1', false)
  await host.runtime.scheduler.flush()
  const demoted = await player('read', {
    revision: privateView.revision, catalogRevision: privateView.catalogRevision, full: true,
  })
  assert(!demoted.scene.pieces.some((t) => t.id === 'p4'))
  assert.equal(demoted.gm, false)
  const filteredDelta = await player('read', {
    revision: beforeHide.revision,
    catalogRevision: beforeHide.catalogRevision,
    full: false,
  })
  assert(!filteredDelta.delta.pieces.ids.includes('p4'))
  assert(!JSON.stringify(filteredDelta).includes('secret-unit'))
  await order('sort', { ids: ['p0', 'p4', 'p3'] })
  const publicTurn = (await player('read')).scene.battle
  await order('next')
  const publicView = await player('read')
  assert.deepEqual(publicView.scene.battle.ids, ['p0', 'p3'])
  assert.deepEqual(publicView.scene.battle, publicTurn)
  assert.equal((await gm('read')).scene.battle.current, 'p4')
  assert(!JSON.stringify(publicView).includes('secret-unit'))
  await assert.rejects(player('lock', { items: [{ id: 'p4' }] }), denied)
  const hidden = { items: [{ id: 'p4' }], gesture: 'hidden' }
  const privateMoves = [], leaks = []
  const offSecret = gm.stream.on('vtt', f => privateMoves.push(f), { audience: 'managers' })
  for (const peer of [player, other]) {
    peer.stream.on('vtt', f => { if (f.moving?.some(m => m.id === 'p4')) leaks.push(f) })
    peer.stream.on('vtt', f => leaks.push(f), { audience: 'managers' })
  }
  await gm('lock', { ...hidden, gesture: 'previous' })
  await gm('lock', hidden)
  await assert.rejects(gm('release', { ...hidden, gesture: 'previous' }), { code: 'REVISION_CONFLICT' })
  await assert.rejects(gm('batch', { ...hidden, gesture: 'previous' }), { code: 'REVISION_CONFLICT' })
  assert(await gm.stream.send('vtt', { board: 'Dungeon', revision: (await gm('read')).revision,
    op: 'drag', gesture: hidden.gesture, items: [{ id: 'p4', x: 321, y: 432, size: 1.75 }] }))
  await host.runtime.scheduler.flush()
  assert.equal(privateMoves[0]?.moving[0]?.id, 'p4')
  assert.equal(privateMoves[0]?.moving[0]?.point.size, 1.75)
  assert.equal((await token('p4')).size, 1)
  assert.deepEqual(leaks, [])
  offSecret()
  await gm('release', hidden)
  await gm('lighting', { dynamic: true, dark: false })
  const beforeDrag = await gm('read')
  const movingEye = { gesture: 'moving-eye', items: [{ id: 'p0', version: (await token('p0')).version }] }
  const lightFrames = []
  const offLight = player.stream.on('vtt', frame => { if (frame.lighting || frame.lightPatch) lightFrames.push(frame) })
  const frame = { board: 'Dungeon', revision: beforeDrag.revision, op: 'drag', gesture: movingEye.gesture,
    items: [{ id: 'p0', x: 780, y: 530 }] }
  await gm('lock', movingEye)
  const fallback = sessions[0].openApp(instance).client
  await fallback.backend.call('vtt.frame', { ...frame, gesture: 'stale' })
  await host.runtime.scheduler.flush()
  assert.equal(lightFrames.length, 0)
  await fallback.backend.call('vtt.frame', frame)
  await host.runtime.scheduler.flush()
  assert.equal(lightFrames.length, 1)
  await fallback.backend.call('vtt.frame', frame)
  await host.runtime.scheduler.flush()
  assert.equal(lightFrames.length, 1, 'duplicate drag should not immediately rebroadcast lighting')
  assert.equal((await gm('read')).revision, beforeDrag.revision)
  await gm('release', movingEye)
  assert.equal((await player('read')).mask, beforeDrag.mask)
  offLight()
  fallback.close()
  await draw('door', 750, 0, 750, 1024)
  const occluded = await player('read')
  assert(!occluded.scene.pieces.some((p) => p.id === 'p3'))
  assert.equal(occluded.scene.battle.known.p3.name, '地精 1')
  assert(occluded.mask.includes('1'))
  assert(!occluded.scene.marks.length)
  await edit(await token('p3'), { name: 'secret-location', label: 'do-not-disclose' })
  assert(!JSON.stringify(await player('read')).includes('secret-location'))
  const wallRev = (await player('read')).revision
  const blockedDrag = []
  const offBlocked = gm.stream.on('vtt', f => { if (f.moving?.length) blockedDrag.push(...f.moving) })
  await player('lock', { items: [{ id: 'p0' }], gesture: 'wall-drag' })
  await player.stream.send('vtt', {
    board: 'Dungeon', revision: wallRev, op: 'drag', gesture: 'wall-drag',
    items: [{ id: 'p0', x: 820, y: 480 }],
  })
  await host.runtime.scheduler.flush()
  offBlocked()
  assert.ok(blockedDrag.length > 0 && blockedDrag[0].point.x < 750)
  await player('release', { items: [{ id: 'p0' }], gesture: 'wall-drag' })
  const door = (await gm('read')).scene.marks[0]
  assert.equal((await player('read')).scene.doors, undefined)
  await assert.rejects(player('toggleDoor', { id: door.id, version: door.version }), denied)
  await gm('doorPolicy', { allowPlayerDoors: true })
  assert.deepEqual((await player('read')).scene.doors?.map(d => d.id), [door.id])
  await player('toggleDoor', { id: door.id, version: door.version })
  assert((await player('read')).scene.pieces.some((p) => p.id === 'p3'))
  await gm('doorPolicy', { allowPlayerDoors: false })
  await draw('fog', 800, 0, 1600, 1024)
  assert(!(await player('read')).scene.pieces.some((p) => p.id === 'p3'))
  await gm('clearFog')
  await gm('lighting', { dynamic: true, dark: true })
  assert.equal((await player('read')).scene.pieces.length, 0)
  await edit(await token('p0'), { dim: 4, light: 1, lit: true, angle: 120 })
  assert((await player('read')).mask.includes('3'))
  await edit(await token('p0'), { lit: false, angle: 360 })
  await draw('light', 620, 480, 800, 480)
  assert((await player('read')).scene.pieces.length > 0)
  await gm('lighting', { dynamic: false, dark: false })
  const origin = await token('p0')
  const cross = async path => player('batch', { items: [
    { id: 'p0', version: (await token('p0')).version, patch: { x: 820, y: 480 }, path },
  ] })
  await cross()
  await gm('toggleDoor', { id: door.id })
  const blocked = { code: 'APP_ERROR', message: '路径被墙体阻挡' }
  await assert.rejects(player('undo'), blocked)
  assert.equal((await token('p0')).x, 820)
  await gm('toggleDoor', { id: door.id })
  await player('undo')
  await gm('toggleDoor', { id: door.id })
  await assert.rejects(player('redo'), blocked)
  await gm('toggleDoor', { id: door.id })
  await player('redo')
  await player('undo')
  const obstacle = await draw('wall', 750, 200, 750, 800)
  await cross([{ x: origin.x, y: 100 }, { x: 820, y: 100 }])
  await player('undo')
  await player('redo')
  await player('undo')
  assert.equal((await token('p0')).x, origin.x)
  await gm('draw', { id: obstacle.id, version: 1, remove: true })
  await draw('fog', 800, 0, 1600, 1024)
  const line = { kind: 'line', width: 2, color: '#eeeeee', rotation: 90,
    points: [{ x: 750, y: 300 }, { x: 750, y: 500 }] }
  await assert.rejects(player('draw', { mark: line }), denied)
  const hiddenLine = await gm('draw', { mark: line })
  assert(!(await player('read')).scene.marks.some(m => m.id === hiddenLine.id))
  await gm('clearFog')
  assert((await player('read')).scene.marks.some(m => m.id === hiddenLine.id))
  await gm('draw', { id: hiddenLine.id, version: 1, remove: true })
  await order('end')
  assert.equal((await gm('read')).scene.pieces.length, 6)
  const p = await token('p1')
  await player('batch', {
    items: [
      {
        id: p.id,
        version: p.version,
        patch: { bars: [{ name: 'HP', max: 12, value: 9, color: '#ff0000' }] },
      },
    ],
  })
  await player('undo')
  assert.equal((await token('p1')).bars.length, 0)
  await player('redo')
  assert.equal((await token('p1')).bars[0].value, 9)
  await edit(await token('p1'), { locked: true })
  await assert.rejects(player('undo'), (e) => e.code === 'REVISION_CONFLICT')
  await assert.rejects(player('lock', { items: [{ id: 'p1' }] }), denied)
  await edit(await token('p2'), {
    bars: [{ name: 'secret-bar', max: 20, value: 14, color: '#ff0000', private: true }],
  })
  const visible = (await player('read')).scene.pieces.find((p) => p.id === 'p2')
  assert.equal(visible.bars.length, 0)
  await player('batch', {
    items: [
      {
        id: 'p2',
        version: visible.version,
        patch: { bars: [{ name: 'HP', value: 3, max: 5, color: '#225566' }] },
      },
    ],
  })
  assert.equal((await token('p2')).bars[1].name, 'secret-bar')
  assert(!JSON.stringify(await player('read')).includes('secret-bar'))
  await gm('timer', { ms: 60000 })
  assert((await player('read')).scene.timer > Date.now())
  await assert.rejects(player('timer', { ms: 0 }), denied)
  const rain = { kind: 'rain', intensity: 0.8, density: 1, size: 1, speed: 1, opacity: 1, color: '#b4cdea', detail: 0.5, variant: true }
  const storm = {
    on: true, transition: 2, hideUnexplored: true, seed: 12345,
    wind: { angle: 150, speed: 0.5 }, tint: { color: '#3a4660', alpha: 0.3 },
    layers: [rain, { ...rain, kind: 'lightning', color: '#e4ecff' }],
  }
  await gm('weather', { weather: storm })
  const sky = (await player('read')).scene.weather
  assert.deepEqual(sky.layers.map((l) => l.kind), ['rain', 'lightning'])
  assert.equal(sky.seed, 12345)
  await gm('weather', { weather: { ...storm, seed: 999, transition: 5 } })
  assert.deepEqual([(await player('read')).scene.weather.seed, (await gm('read')).scene.weather.transition], [12345, 5])
  await gm('weather', { weather: { ...storm, seed: 999 }, reseed: true })
  assert.equal((await gm('read')).scene.weather.seed, 999)
  await assert.rejects(player('weather', { weather: storm }), denied)
  for (const bad of [
    { layers: [rain, rain] },
    { layers: Array.from({ length: 5 }, (_, i) => ({ ...rain, kind: ['rain', 'snow', 'fog', 'dust', 'leaves'][i] })) },
    { layers: [{ ...rain, kind: 'meteor' }] },
    { layers: [{ ...rain, intensity: 2 }] },
    { tint: { color: 'red', alpha: 0.2 } },
    { tint: { color: '#000000', alpha: 0.9 } },
    { wind: { angle: -1, speed: 0.5 } },
  ])
    await assert.rejects(gm('weather', { weather: { ...storm, ...bad } }), { code: 'INVALID_PARAMS' })
  assert.equal((await other('read')).scene.weather, undefined)
  const thunders = []
  const offThunder = gm.stream.on('vtt', (f) => f.signal?.kind === 'thunder' && thunders.push(f.signal))
  const hears = []
  const offHear = player.stream.on('vtt', (f) => f.signal?.kind === 'thunder' && hears.push(f.signal))
  const revision = (await gm('read')).revision
  const strike = (c, seed) => c.stream.send('vtt', { op: 'signal', kind: 'thunder', board: 'Dungeon', x: 800, y: 512, seed, revision })
  // Only the GM may strike, and only with a valid seed.
  assert(await strike(gm, 4242))
  await strike(player, 77).catch(() => {})
  await strike(gm, 0).catch(() => {})
  await host.runtime.scheduler.flush()
  assert.deepEqual(hears.map((s) => s.seed), [4242])
  assert(thunders.every((s) => s.seed === 4242))
  offThunder()
  offHear()
  const materialUrl = 'https://example.invalid/api/v1/attachment/demo'
  const thumbUrl = 'https://example.invalid/api/v1/attachment/demothumb'
  const importData = {
    name: 'DD2VTT', url: materialUrl, thumbUrl, width: 640, height: 480,
    grid: { ...(await gm('read')).board.grid, size: 32 }, walls: chain.items,
  }
  await assert.rejects(player('map', importData), denied)
  await assert.rejects(gm('map', { ...importData, thumbUrl: 'https://evil.example/a.png' }), e => e.code === 'INVALID_PARAMS')
  await assert.rejects(gm('map', { ...importData, walls: [{ kind: 'fog' }] }), e => e.code === 'INVALID_PARAMS')
  assert(!(await gm('read')).catalog.maps.some(m => m.name === importData.name))
  const imported = await gm('map', importData)
  await assert.rejects(player('exportMap', imported), denied)
  const exported = await gm('exportMap', imported)
  assert.equal(exported.board.thumbUrl, thumbUrl)
  const updatedThumb = 'https://example.invalid/api/v1/attachment/demothumb2'
  await assert.rejects(player('mapThumb', { id: imported.id, thumbUrl: updatedThumb }), denied)
  await gm('mapThumb', { id: imported.id, thumbUrl: updatedThumb })
  assert.equal((await gm('read')).catalog.maps.find(m => m.id === imported.id).thumbUrl, updatedThumb)
  assert.deepEqual(exported.walls, chain.items)
  assert.equal(exported.board.grid.size, 32)
  assert.equal((await gm('read')).board.id, 'Dungeon')
  await gm('deleteMap', imported)
  const material = await player('asset', {
    name: 'test',
    folder: 'A',
    url: materialUrl,
  })
  assert((await other('read')).catalog.assets.some((a) => a.id === material.id))
  await assert.rejects(other('deleteAsset', { id: material.id }), denied)
  await player('spawn', { asset: material.id, x: 400, y: 300 })
  await assert.rejects(player('deleteAsset', { id: material.id }))
  const library = (who, library, action, ids, more = {}) => who('library', { library, action, ids, ...more })
  const maps = async () => (await gm('read')).catalog.maps
  const pieces = async () => (await gm('read')).catalog.assets
  const copied = await library(gm, 'maps', 'copy', ['Dungeon', 'Grass'])
  assert.equal(copied.created.length, 2)
  let list = await maps()
  const dungeonCopy = list.find((m) => m.id === copied.created[0])
  assert.deepEqual([dungeonCopy.source, dungeonCopy.name, dungeonCopy.folder, dungeonCopy.url], ['Dungeon', '星陨地宫 副本', '我的地图', ''])
  assert.equal(list.indexOf(dungeonCopy), list.findIndex((m) => m.id === 'Dungeon') + 1)
  assert.equal((await library(gm, 'maps', 'copy', ['Dungeon'])).done.length, 1)
  assert((await maps()).some((m) => m.name === '星陨地宫 副本 2'))
  await assert.rejects(library(player, 'maps', 'delete', copied.created), denied)
  const names = { [copied.created[0]]: '遗迹 A', [copied.created[1]]: '草原 B' }
  assert.deepEqual((await library(gm, 'maps', 'rename', copied.created, { names })).done, copied.created)
  await library(gm, 'maps', 'grid', [copied.created[0], 'Stone'], { grid: { size: 50, unit: 'm', x: 999 } })
  list = await maps()
  assert.deepEqual([list.find((m) => m.id === 'Stone').grid.size, list.find((m) => m.id === copied.created[0]).grid.unit],
    [50, 'm'])
  assert.equal(list.find((m) => m.id === 'Stone').grid.x, 0)
  await assert.rejects(library(gm, 'maps', 'grid', ['Stone'], { grid: { size: 2 } }), { code: 'INVALID_PARAMS' })
  const extra = list.filter((m) => m.owner).map((m) => m.id)
  assert.deepEqual((await library(gm, 'maps', 'delete', [...extra, 'Grass'])).skipped, [{ id: 'Grass', code: 'BUILTIN' }])
  assert(!(await maps()).some((m) => m.owner))
  const doubles = await library(player, 'assets', 'copy', ['Wizard', material.id])
  const [wizardCopy, materialCopy] = doubles.created
  const assetList = await pieces()
  const made = doubles.created.map((id) => assetList.find((a) => a.id === id))
  assert.deepEqual(made.map((a) => [a.source, a.folder, a.url]),
    [['Wizard', '我的上传', ''], [undefined, 'A', materialUrl]])
  await assert.rejects(library(other, 'assets', 'move', doubles.created, { folder: '队伍' }), denied)
  const moved = await library(player, 'assets', 'move', [wizardCopy, materialCopy, 'Wizard'], { folder: '队伍' })
  assert.deepEqual([moved.done, moved.skipped], [doubles.created, [{ id: 'Wizard', code: 'PERMISSION_DENIED' }]])
  const starred = await player('favorite', { ids: [...doubles.created, 'Fighter', 'Gone'], value: true })
  assert(['Fighter', ...doubles.created].every((id) => starred.favorites.includes(id)) && !starred.favorites.includes('Gone'))
  assert.deepEqual((await player('favorite', { ids: doubles.created, value: false })).favorites.filter((id) =>
    doubles.created.includes(id)), [])
  await player('createFolder', { library: 'assets', name: '临时' })
  await player('renameFolder', { library: 'assets', from: '临时', to: '临时 2' })
  await assert.rejects(player('renameFolder', { library: 'assets', from: '职业', to: '我的职业' }), denied)
  // The RPC adapter maps non-public application codes (NOT_EMPTY) to APP_ERROR.
  const notEmpty = { code: 'APP_ERROR', message: '文件夹不为空' }
  await assert.rejects(player('deleteFolder', { library: 'assets', name: '队伍' }), notEmpty)
  await player('deleteFolder', { library: 'assets', name: '临时 2' })
  const removal = await library(player, 'assets', 'delete', [material.id, ...doubles.created])
  assert.deepEqual([removal.done, removal.skipped], [doubles.created, [{ id: material.id, code: 'IN_USE' }]])
  const before = (await gm('read')).scene.pieces.length
  const placed = await player('spawn', { items: [{ asset: 'Wizard', x: 400, y: 300 }, { asset: 'Fighter', x: 464, y: 300 }] })
  assert.equal(placed.id.length, 2)
  assert.equal((await gm('read')).scene.pieces.length, before + 2)
  await player('undo')
  assert.equal((await gm('read')).scene.pieces.length, before)
  assert.equal((await other('read')).scene.pieces.length, 5)
  await gm('switch', { id: 'Stone' })
  assert.equal((await player('read')).board.id, 'Stone')
  const preset = async (who, data) => who('tokenPreset', { catalogRevision: (await who('read')).catalogRevision, ...data })
  const create = async (name, parentId = '') => (await gm('createFolder', { library: 'assets', name, parentId })).id
  const rootId = await create('遭遇')
  const sub = await create('入口', rootId)
  const third = await create('第三层', sub)
  const fifth = await create('第五层', await create('第四层', third))
  await assert.rejects(create('第六层', fifth), { code: 'INVALID_PARAMS' })
  await assert.rejects(gm('moveFolder', { library: 'assets', id: rootId, parentId: sub }), { code: 'INVALID_PARAMS' })
  await assert.rejects(gm('deleteFolder', { library: 'assets', id: rootId }), notEmpty)
  const place = async (who, asset) => token((await who('spawn', { board: 'Stone', x: 200, y: 200, asset })).id)
  const normal = await place(gm, 'Wizard')
  assert.deepEqual([normal.size, normal.sight, normal.angle, normal.lit, normal.shareVision], [1, 6, 360, false, false])
  await gm('lighting', { board: 'Stone', dynamic: true, dark: false })
  assert.equal((await player('read')).scene.pieces.length, 0)
  await gm('lighting', { board: 'Stone', dynamic: false, dark: false })
  const { id: [saved] } = await preset(player, {
    ids: ['Wizard'], patch: { size: 3 }, name: '法师模板', saveAs: true, destination: sub,
  })
  assert.equal((await pieces()).find(a => a.id === saved).source, 'Wizard')
  const secret = { name: 'secret-hp', max: 20, value: 20, private: true, color: '#334455' }
  await preset(gm, { folderId: rootId, patch: { size: 2, sight: 12, lit: true, bars: [secret], shareVision: true } })
  await preset(gm, { folderId: sub, patch: { lit: false, angle: 180 } })
  await assert.rejects(preset(player, { ids: [saved], patch: { shareVision: true } }), denied)
  await assert.rejects(preset(player, { ids: [saved], patch: { bars: [secret] } }), denied)
  await assert.rejects(preset(player, { ids: [saved], patch: { x: 0 } }), { code: 'INVALID_PARAMS' })
  await assert.rejects(preset(gm, { ids: [saved], patch: { size: 0 } }), { code: 'INVALID_PARAMS' })
  await assert.rejects(preset(gm, { ids: [saved], patch: {}, catalogRevision: -1 }), { code: 'REVISION_CONFLICT' })
  const placedTemplate = await place(gm, saved)
  assert.deepEqual([placedTemplate.size, placedTemplate.lit, placedTemplate.sight, placedTemplate.angle,
    placedTemplate.shareVision, placedTemplate.bars], [3, false, 12, 180, true, [secret]])
  assert(!JSON.stringify((await player('read')).catalog).includes('secret-hp'))
  assert(!JSON.stringify((await gm('read', { preview: true })).catalog).includes('secret-hp'))
  const safe = await place(player, saved)
  assert.deepEqual([safe.shareVision, safe.bars], [false, []])
  await preset(player, { ids: [saved], patch: { size: null, bars: [] } })
  await preset(gm, { folderId: rootId, patch: { size: 4, sight: 0 } })
  const reset = await place(gm, saved)
  assert.deepEqual([reset.size, reset.sight, reset.bars], [4, 0, []])
  assert.equal((await token(placedTemplate.id)).size, 3)
  await gm('moveFolder', { library: 'assets', id: sub, parentId: '' })
  assert.equal((await place(gm, saved)).size, 1)
  const copiedTree = await player('copyFolder', { library: 'assets', id: sub })
  const afterCopy = (await gm('read')).catalog
  assert(afterCopy.tokenFolders.some(f => f.parentId === copiedTree.id && f.name === '第三层'))
  assert(afterCopy.assets.some(a => a.folderId === copiedTree.id && a.source === 'Wizard' && a.id !== saved))
  assert.deepEqual(afterCopy.tokenFolders.find(f => f.id === copiedTree.id).preset, { lit: false })
  console.log('Token templates, folder inheritance, snapshots, permissions and vision passed')
  assert.equal((await other('read')).board.id, 'Dungeon')
  await gm('switch', { id: 'Dungeon' })
  sessions[1].disconnect()
  sessions[1].reconnect()
  const restored = await player('read')
  assert.equal(restored.scene.weather?.seed, 999)
  assert.equal((await gm('read')).scene.pieces.length, 7)
  assert.equal(restored.scene.pieces.length, 6)
  assert(!restored.scene.pieces.some((t) => t.id === 'p4'))
  assert(restored.scene.pieces.some((t) => t.asset === material.id))
  console.log(
    'Access, fog, light, doors, exploration, initiative, undo, library, isolation and reconnect passed',
  )
  const start = performance.now()
  for (let i = 7; i < 100; i++)
    await players[i % 12]('spawn', {
      asset: 'Fighter',
      x: 32 + (i % 20) * 64,
      y: 32 + Math.floor(i / 20) * 64,
    })
  const ready = performance.now()
  const batch = await Promise.all(players.map((c) => c('read')))
  const read = performance.now()
  assert.equal(batch[0].scene.pieces.length, 100)
  assert(batch.slice(1).every((v) => v.scene.pieces.length === 99))
  const tokens = batch[0].scene.pieces.slice(10, 22)
  const moves = players.map(() => new Set())
  players.forEach((c, i) => c.stream.on('vtt', f => {
    if (f.user !== batch[i].uid) for (const item of f.moving || []) moves[i].add(item.id)
  }))
  other.stream.on('vtt', f => leaks.push(f))
  await Promise.all(players.map((c, i) => c('lock', { gesture: `g${i}`, items: [{ id: tokens[i].id }] })))
  const previews = await Promise.all(players.map((c, i) => c.stream.send('vtt', {
    op: 'drag', gesture: `g${i}`, board: 'Dungeon', revision: batch[i].revision,
    items: [{ id: tokens[i].id, x: 420 + i * 10, y: 450 }],
  })))
  await host.runtime.scheduler.flush()
  assert(previews.every(Boolean))
  assert(moves.every(m => m.size === 11))
  assert.deepEqual(leaks, [])
  assert.equal((await gm('read')).revision, batch[0].revision)
  const results = await Promise.allSettled(
    players.map((c, i) =>
      c('batch', { gesture: `g${i}`, items: [{ id: tokens[i].id, version: 1, patch: { x: 420 + i * 10, y: 450 } }] }),
    ),
  )
  const failed = results.filter((x) => x.status === 'rejected')
  assert.equal(failed.length, 0, failed[0]?.reason?.message)
  const stop = performance.now()
  const final = await gm('read')
  tokens.forEach((t, i) => assert.equal(final.scene.pieces.find((p) => p.id === t.id).x, 420 + i * 10))
  const publicBase = await players[1]('read')
  const ackBase = Object.fromEntries(['uid', 'revision', 'catalogRevision', 'gm', 'libraryManager', 'canEdit']
    .map(key => [key, publicBase[key]]))
  const ackToken = publicBase.scene.pieces.find(t => t.id === tokens[1].id)
  const ackMove = { gesture: 'ack', items: [{ id: ackToken.id, version: ackToken.version, patch: { x: 432, y: 450 } }] }
  await players[1]('lock', ackMove)
  const ack = await players[1]('batch', { ...ackMove, base: ackBase })
  assert.equal(ack.change.delta.pieces.changed[0].x, 432)
  assert.deepEqual(ack.change.delta.pieces.ids, publicBase.scene.pieces.map(p => p.id))
  assert.equal(ack.change.delta.pieces.ids.length, 99)
  const raised = await token(ackToken.id)
  const flight = { items: [{ id: raised.id, version: raised.version, patch: { elevation: 2.5, standee: 'token', tilt: -135 } }] }
  await assert.rejects(other('batch', flight), denied)
  await player('batch', flight)
  assert.equal((await token(raised.id)).elevation, 2.5)
  assert.equal((await token(raised.id)).tilt, -135)
  await player('undo')
  assert.equal((await token(raised.id)).elevation ?? 0, 0)
  assert.equal((await token(raised.id)).tilt ?? 0, 0)
  await player('redo')
  assert.equal((await token(raised.id)).standee, 'token')
  assert.equal((await token(raised.id)).tilt, -135)
  await gm('lighting', { dynamic: true, dark: false })
  await Promise.all(players.map((c) => c('read')))
  const illuminated = performance.now()
  for (let i = 0; i < 3; i++) {
    const points = Array.from({ length: 320 }, (_, j) => ({ x: 320 + j * 0.51, y: 320 + i + j * 0.37 }))
    await gm('draw', { mark: { kind: 'brush', points, color: '#aa5555', width: 2 } })
  }
  const large = await gm('read')
  assert.equal(large.scene.pieces.length, 100)
  assert.equal(large.scene.marks.at(-1).points.length, 320)
  instance.stopBackend()
  const restarted = await gm('read')
  assert.deepEqual(restarted.scene, large.scene)
  assert.deepEqual(restarted.catalog.folders, { maps: ['遗迹'], assets: ['队伍', '遭遇', '入口', '入口 副本'] })
  assert.deepEqual(restarted.catalog.tokenFolders, large.catalog.tokenFolders)
  assert.deepEqual(restarted.catalog.assets, large.catalog.assets)
  console.log({
    clients: players.length,
    pieces: final.scene.pieces.length,
    seedMs: Math.round(ready - start),
    readMs: Math.round(read - ready),
    concurrentDragMs: Math.round(stop - read),
    lightingAndReadsMs: Math.round(illuminated - stop),
    restarted: true,
  })
} finally {
  await host.close()
}
