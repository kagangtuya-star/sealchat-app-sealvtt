import test from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'

// Run the actual connection loop with a controllable Embed transport and clock.
const hooks = registerHooks({
  resolve(name, context, next) {
    if (name === 'vue' || name === '@sealchat/channel-app-sdk') {
      const source = name === 'vue'
        ? 'export const ref = value => ({value}), shallowRef = ref'
        : 'export const SealChatEmbed = {connect: () => window.connect()}'
      return { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(source)}` }
    }
    return next(['./model', './geometry'].includes(name) ? `${name}.ts` : name, context)
  },
})
const { connection } = await import('../src/connection.ts')
hooks.deregister()

function setup(t) {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'] })
  const doc = new EventTarget()
  const calls = { reads: 0, members: 0, connects: 0 }
  const events = {}
  const client = {
    events: { on: (key, fn) => { events[key] = fn } },
    realtime: { on() {} },
    context: { onChanged(fn) { events.context = fn } },
    connection: { onChanged(fn) { events.status = fn } },
    session: { onClosed(fn) { events.close = fn } },
    members: { onChanged() {}, async list() { calls.members++; return [] } },
    backend: { async call(_, data) {
      if (data.op !== 'read') {
        if (calls.write) return calls.write(data)
        if (calls.writeError) {
          calls.writes = (calls.writes || 0) + 1
          throw calls.writeError
        }
        events['vtt.changed']({})
        return {}
      }
      calls.reads++
      if (calls.fail) throw Error('script exceeded its execution budget')
      return { board: { id: 'Dungeon' }, revision: 1 }
    } },
    close() {},
  }
  globalThis.window = { setInterval, setTimeout, connect: async () => { calls.connects++; return client } }
  globalThis.document = doc
  globalThis.cancelAnimationFrame = () => {}
  const api = connection()
  t.after(() => {
    api.stop()
    delete globalThis.window
    delete globalThis.document
    delete globalThis.cancelAnimationFrame
  })
  async function tick(ms) {
    t.mock.timers.tick(ms)
    await new Promise(resolve => setImmediate(resolve))
  }
  return { api, calls, events, doc, tick }
}

test('idle fallback and visibility recovery do not poll hidden boards', async t => {
  const { api, calls, doc, tick } = setup(t)
  await api.start()
  await tick(60000)
  assert.deepEqual(calls, { reads: 1, members: 1, connects: 1 })
  await tick(80000)
  assert.equal(calls.reads, 2)
  assert.equal(calls.members, 1)
  doc.hidden = true
  doc.dispatchEvent(new Event('visibilitychange'))
  await tick(360000)
  assert.equal(calls.reads, 2)
  assert.equal(calls.members, 1)
  doc.hidden = false
  doc.dispatchEvent(new Event('visibilitychange'))
  await tick(0)
  assert.equal(calls.reads, 3)
  assert.equal(calls.members, 2)
})

test('local write consumes its broadcast; remote bursts still refresh', async t => {
  const { api, calls, events, tick } = setup(t)
  await api.start()
  await api.update({ op: 'lighting' })
  await tick(200)
  assert.equal(calls.reads, 2)
  for (let i = 0; i < 10; i++) events['vtt.changed']({})
  await tick(200)
  assert.equal(calls.reads, 3)
})

test('drag acknowledgement consumes own event but not a newer remote revision', async t => {
  const { api, calls, events, tick } = setup(t)
  await api.start()
  api.state.value.scene = { pieces: [], marks: [] }
  const empty = { ids: [], changed: [] }
  calls.write = ({ base }) => {
    const revision = base.revision + 1
    events['vtt.changed']({ board: 'Dungeon', revision })
    return { revision, change: { delta: { pieces: empty, marks: empty } } }
  }
  await api.update({ op: 'batch', gesture: 'drag1' })
  await tick(100)
  assert.equal(api.state.value.revision, 2)
  assert.equal(calls.reads, 1)
  await api.update({ op: 'batch', gesture: 'drag2' })
  events['vtt.changed']({ board: 'Dungeon', revision: 4 })
  await tick(100)
  assert.equal(calls.reads, 2)
})

test('late scene broadcasts skip only revisions already applied on this board', async t => {
  const { api, calls, events, tick } = setup(t)
  await api.start()
  events['vtt.changed']({ board: 'Dungeon', revision: 1 })
  await tick(200)
  assert.equal(calls.reads, 1)
  events['vtt.changed']({ board: 'Dungeon', revision: 2 })
  await tick(200)
  assert.equal(calls.reads, 2)
  events['vtt.changed']({ board: 'Other', revision: 1 })
  await tick(200)
  assert.equal(calls.reads, 3)
})

test('hidden notifications are reconciled once on return, even before fallback is due', async t => {
  const { api, calls, events, doc, tick } = setup(t)
  await api.start()
  events['vtt.changed']({})
  doc.hidden = true
  doc.dispatchEvent(new Event('visibilitychange'))
  events['vtt.changed']({})
  await tick(500)
  assert.equal(calls.reads, 1)
  doc.hidden = false
  doc.dispatchEvent(new Event('visibilitychange'))
  await tick(0)
  assert.equal(calls.reads, 2)
  assert.equal(calls.members, 1)
})

test('offline and closed sessions stop timers; only a closed session needs a new client', async t => {
  const { api, calls, events, tick } = setup(t)
  await api.start()
  events.status({ state: 'disconnected' })
  await tick(360000)
  assert.deepEqual(calls, { reads: 1, members: 1, connects: 1 })
  events.status({ state: 'connected' })
  await tick(0)
  assert.deepEqual(calls, { reads: 2, members: 2, connects: 1 })
  events.close()
  await tick(360000)
  assert.equal(api.state.value, undefined)
  assert.equal(calls.reads, 2)
  await Promise.all([api.start(), api.start()])
  assert.deepEqual(calls, { reads: 3, members: 3, connects: 2 })
})

test('recovering VM delays reads, suppresses bursts and never retries writes', async t => {
  const { api, calls, events, tick } = setup(t)
  await api.start()
  calls.writeError = Object.assign(Error('runtime is recovering from a fault'), {
    code: 'RUNTIME_BUSY', details: { retryAfterMs: 2300 },
  })
  await api.update({ op: 'batch' })
  events['vtt.changed']({})
  await api.refresh()
  await api.update({ op: 'batch' })
  await tick(2299)
  assert.equal(calls.reads, 1)
  assert.equal(calls.writes, 1)
  await tick(260)
  assert.equal(calls.reads, 2)
  assert.equal(calls.writes, 1)
  assert.equal(api.syncError.value, '')
})

test('budget errors back off despite broadcasts; retry reuses the session', async t => {
  const { api, calls, events, tick } = setup(t)
  calls.fail = true
  await api.start()
  for (const delay of [5000, 15000, 30000, 60000]) {
    const before = calls.reads
    events['vtt.changed']({})
    await tick(delay - 1)
    assert.equal(calls.reads, before)
    await tick(1)
    assert.equal(calls.reads, before + 1)
  }
  await tick(360000)
  assert.equal(calls.reads, 5)
  calls.fail = false
  await Promise.all([api.start(), api.start()])
  assert.equal(calls.connects, 1)
  assert.equal(calls.reads, 6)
  assert.ok(api.state.value)
})
