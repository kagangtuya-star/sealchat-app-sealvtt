import assert from 'node:assert/strict'
import { realpathSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const cli = realpathSync(process.argv[2])
const { startDev } = await import(pathToFileURL(resolve(dirname(cli), 'index.mjs')))
const duration = Number(process.argv[3] || 30) * 1000
const host = await startDev(fileURLToPath(new URL('../', import.meta.url)), { port: 0, static: true })
try {
  const world = host.runtime.worlds.get('W')
  const channel = world.channels.get('C1')
  const instance = world.instances.get('app')
  const open = vc => vc.openApp(instance).client
  const [alice, bob, side] = [...host.runtime.clients].map(open)
  const clients = [alice, bob]
  for (let i = 2; i < 12; i++) clients.push(open(channel.connect({ userId: `rt${i}`, role: 'member' })))
  const call = (client, op, more = {}) => client.backend.call('vtt', { board: 'Dungeon', op, ...more })
  const sent = new Map()
  let deliveries = 0, leaks = 0, received = 0, accepted = 0, dropped = 0, worst = 0
  const latency = []
  side.realtime.on('vtt', () => leaks++)
  clients.forEach((c, i) => {
    c.realtime.on('vtt', frame => {
      if (frame.moving?.some(m => m.id === 'p4')) leaks++
      if (!frame.signal) return
      deliveries++
      if (i === 0) {
        const t = sent.get(frame.signal.x)
        if (t !== undefined) {
          latency.push(performance.now() - t)
          if (latency.length > 10000) latency.shift()
          received++
        }
      }
    })
    c.realtime.on('vtt', () => { if (i !== 0) leaks++ }, { audience: 'managers' })
  })
  await call(alice, 'switch', { id: 'Dungeon' })
  const enemy = (await call(alice, 'read')).scene.pieces.find(t => t.id === 'p4')
  await call(alice, 'batch', { items: [{ id: 'p4', version: enemy.version, patch: { hidden: true } }] })
  const hidden = await call(alice, 'read')
  await call(alice, 'lock', { items: [{ id: 'p4' }], gesture: 'secret' })
  await alice.realtime.send('vtt', { board: 'Dungeon', revision: hidden.revision, op: 'drag', gesture: 'secret',
    items: [{ id: 'p4', x: 501, y: 305 }] })
  await call(alice, 'release', { items: [{ id: 'p4' }], gesture: 'secret' })
  for (let i = 6; i < 100; i++) await call(alice, 'spawn', { asset: 'Fighter', x: 100 + i, y: 300 })
  const scene = await call(alice, 'read')
  assert.equal(scene.scene.pieces.length, 100)
  const rev = scene.revision
  const start = performance.now()
  const heap = () => Math.round(process.memoryUsage().heapUsed / 1048576)
  const initial = heap()
  let tick = 0, last = start, peak = initial
  while (performance.now() - start < duration) {
    const now = performance.now()
    const jobs = clients.map((c, i) => {
      const x = 200 + i + (tick % 50) * 12
      sent.set(x, now)
      return c.realtime.send('vtt', { board: 'Dungeon', revision: rev, op: 'signal', kind: 'cursor', x, y: 400 })
    })
    if (tick % 20 === 0) {
      const view = await call(bob, 'read')
      assert.equal(view.revision, rev)
      assert.equal(view.scene.pieces.length, 99)
      worst = Math.max(worst, performance.now() - now)
    }
    for (const ok of await Promise.all(jobs)) ok ? accepted++ : dropped++
    tick++
    if (now - last >= 10000) {
      peak = Math.max(peak, heap())
      last = now
    }
    const wait = now + 50 - performance.now()
    if (wait > 0) await new Promise(r => setTimeout(r, wait))
  }
  await host.runtime.scheduler.flush()
  assert.equal(leaks, 0)
  assert.ok(received > 0 && deliveries >= accepted * 11)
  assert.equal((await call(alice, 'read')).revision, rev)
  latency.sort((a, b) => a - b)
  console.log({ seconds: (performance.now() - start) / 1000, clients: clients.length, pieces: 100, tick,
    accepted, dropped, deliveries, leaks, p95Last10kMs: Math.round(latency[Math.floor(latency.length * 0.95)]),
    worstReadMs: Math.round(worst), heapMiB: { initial, peak: Math.max(peak, heap()), final: heap() } })
} finally {
  await host.close()
}
