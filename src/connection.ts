import { ref, shallowRef } from 'vue'
import { SealChatEmbed, type ChannelEmbedClient } from '@sealchat/channel-app-sdk'
import { applyLightPatch, defaultMoveSpeed, distance, unpackMask, type State, type Mark, type Piece, type Point } from './model'
import { unpackScene } from './geometry'

// Member avatars can be attachment IDs, not URLs. Keep the gateway's deployment prefix.
function avatarURL(value?: string) {
  const raw = value?.trim()
  if (!raw) return ''
  if (/^(https?:|data:image\/|blob:|\/\/)/i.test(raw)) return raw
  const prefix = location.pathname.match(/^(.*)\/api\/v1\/embed-(?:runtime|assets)\//)?.[1] || ''
  const id = raw.match(/^(?:id:)?([A-Za-z0-9_-]+)$/)?.[1]
  if (id) return `${location.origin}${prefix}/api/v1/attachment/${id}`
  const path = raw.match(/^\/?api\/v1\/attachment\/(?:id:)?([A-Za-z0-9_-]+)$/)?.[1]
  return path ? `${location.origin}${prefix}/api/v1/attachment/${path}` : ''
}

function merge<T extends Piece | Mark>(current: T[], delta: { changed: T[]; ids: string[] }) {
  const items = new Map([...current, ...delta.changed].map((t) => [t.id, t]))
  return delta.ids.map((id) => items.get(id)!)
}

export function connection() {
  const state = shallowRef<State>()
  const live = shallowRef({ moving: [], signals: [] } as any)
  const members = ref<any[]>([])
  const message = ref('')
  const syncError = ref('')
  const connected = ref(false)
  const dialogueClient = shallowRef<ChannelEmbedClient>()
  // Map switches can mount the next overlay before the previous request resolves.
  let subscriptions = Promise.resolve()
  let subscriptionVersion = 0
  function subscribeRoles(identityIds: string[]) {
    const current = dialogueClient.value
    const version = ++subscriptionVersion
    subscriptions = subscriptions.then(async () => {
      if (version !== subscriptionVersion || !current || current !== dialogueClient.value) return
      if (identityIds.length) await current.theater.dialogue.subscribeMany({ identityIds })
      else await current.theater.dialogue.unsubscribe()
    }).catch(() => {
      if (version === subscriptionVersion && identityIds.length && connected.value) tell('对白订阅失败，请检查宿主版本和应用授权')
    })
  }
  let client: ChannelEmbedClient
  let timer = 0,
    sceneTimer = 0,
    memberTimer = 0,
    eventTimer = 0,
    expiry = 0,
    dirty = false,
    offline = false,
    preview = false,
    closed = false
  let epoch = 0, animation = 0
  let active = false, starting = false, failures = 0
  let sceneDue = Infinity, membersDue = Infinity
  let recovering = false
  const retries = [5000, 15000, 30000, 60000]
  const jitter = (ms: number) => Math.round(ms * (0.85 + Math.random() * 0.3))
  type Pose = Point & { size?: number }
  type Motion = { id: string; user: string; point: Pose; from: Pose; target: Pose; at: number; until: number; duration: number }
  const motion = new Map<string, Motion>()
  let lighting: { mask: string; edges: string; until: number; user: string } | undefined
  const noteListeners = new Set<(signal: { doc: string; rev: number }) => void>()
  const signals = new Map<string, any>()
  let rpcFrames = false, sending = false, frameTimer = 0
  const queued = new Map<string, any>()
  function resetLive() {
    queued.clear()
    clearTimeout(frameTimer)
    frameTimer = 0
    clearTimeout(expiry)
    cancelAnimationFrame(animation)
    animation = 0
    motion.clear()
    lighting = undefined
    signals.clear()
    live.value = { moving: [], signals: [] }
  }
  function paint() {
    animation = 0
    clearTimeout(expiry)
    const now = performance.now()
    let next = Infinity, moving = false
    for (const [id, m] of motion) {
      if (m.until <= now) { motion.delete(id); continue }
      const t = Math.min(1, (now - m.at) / m.duration)
      m.point = { x: m.from.x + t * (m.target.x - m.from.x), y: m.from.y + t * (m.target.y - m.from.y) }
      if (m.target.size !== undefined) {
        const start = m.from.size ?? m.target.size
        m.point.size = start + t * (m.target.size - start)
      }
      moving ||= t < 1
      next = Math.min(next, m.until)
    }
    for (const [key, signal] of signals) {
      if (signal.until <= now) signals.delete(key)
      else next = Math.min(next, signal.until)
    }
    if (lighting && lighting.until <= now) lighting = undefined
    if (lighting) next = Math.min(next, lighting.until)
    live.value = { moving: [...motion.values()], signals: [...signals.values()], mask: lighting?.mask, edges: lighting?.edges }
    if (moving) animation = requestAnimationFrame(paint)
    else if (Number.isFinite(next)) expiry = window.setTimeout(paint, next - now + 1)
  }
  function receive(frame: any, privateFrame = false) {
    const current = state.value
    if (!current || current.board.id !== frame.board || current.revision !== frame.revision ||
        (privateFrame && (!current.gm || current.preview))) return
    const now = performance.now()
    if ((frame.lighting || frame.lightPatch) && current.mask) {
      const light = frame.lightPatch
        ? applyLightPatch(current.mask, current.edges || '', frame.lightPatch)
        : { mask: unpackMask(frame.lighting, current.mask.length), edges: frame.edges }
      lighting = { ...light, until: now + 1200, user: frame.user }
    } else if (frame.moving?.length === 0 && lighting?.user === frame.user) lighting = undefined
    else if (current.uid === frame.user) return
    if (frame.moving) {
      const ids = new Set(frame.moving.map((m: any) => m.id))
      for (const [id, m] of motion) if (m.user === frame.user && !ids.has(id)) motion.delete(id)
      for (const { id, point } of frame.moving) {
        const from = motion.get(id)?.point || current.scene.pieces.find(p => p.id === id)
        if (from) {
          const grid = current.scene.grid
          const ms = distance(from, point) * 1000 / (grid.size * (grid.moveSpeed ?? defaultMoveSpeed))
          const duration = Math.max(35, Math.min(120, ms))
          motion.set(id, { id, user: frame.user, point: from, from, target: point, at: now, until: now + 1200, duration })
        }
      }
    }
    if (frame.signal) {
      const s = frame.signal
      signals.set(`${s.user}:${s.kind}`, { ...s, until: now + (s.kind === 'ping' ? 1600 : 900) })
    }
    clearTimeout(expiry)
    if (!animation) animation = requestAnimationFrame(paint)
  }
  function tell(error: any) {
    message.value = error?.message || String(error)
    clearTimeout(timer)
    timer = window.setTimeout(() => (message.value = ''), 4000)
  }
  function recover(error: any) {
    const hint = error?.details?.retryAfterMs
    const busy = error?.code === 'RUNTIME_BUSY' && (Number.isFinite(hint) || /recovering from a fault/i.test(error.message))
    if (!busy && !/execution budget/i.test(error?.message || String(error))) return false
    if (recovering && sceneDue > Date.now()) return true
    const delay = busy ? (Number.isFinite(hint) ? Math.max(1, Math.min(60000, hint)) : 10000)
      + Math.ceil(Math.random() * 250) : retries[failures++]
    recovering = true
    epoch++ // A read already in flight belongs to the failed runtime.
    dirty = false
    clearTimeout(eventTimer)
    eventTimer = 0
    resetLive()
    client.realtime.cancel?.('vtt', 'drag')
    sceneDue = delay ? Date.now() + delay : Infinity
    syncError.value = delay ? '场景正在恢复，稍后自动同步' : '场景同步超时'
    scheduleScene()
    return true
  }
  // MessagePort cannot clone Vue proxies; only RPC data (never files) is JSON.
  async function call(data: any) {
    if (recovering && data.op !== 'read') throw Error(syncError.value)
    const generation = epoch
    try {
      return await client.backend.call<any>('vtt', JSON.parse(JSON.stringify({ board: state.value?.board.id, ...data })))
    } catch (error) {
      if (generation === epoch && data.op !== 'read' && recover(error)) throw Error(syncError.value)
      throw error
    }
  }
  let pending: Promise<void> | undefined
  let notifiedRevision = 0
  function pause() {
    clearTimeout(sceneTimer)
    clearTimeout(memberTimer)
    clearTimeout(eventTimer)
    eventTimer = 0
  }
  function scheduleScene() {
    clearTimeout(sceneTimer)
    if (active && !offline && !document.hidden && Number.isFinite(sceneDue))
      sceneTimer = window.setTimeout(refresh, Math.max(0, sceneDue - Date.now()))
  }
  function scheduleMembers() {
    clearTimeout(memberTimer)
    if (active && !offline && !document.hidden && Number.isFinite(membersDue))
      memberTimer = window.setTimeout(online, Math.max(0, membersDue - Date.now()))
  }
  function visibility() {
    if (document.hidden) {
      if (eventTimer) sceneDue = Date.now()
      pause()
    } else {
      scheduleScene()
      scheduleMembers()
    }
  }
  function changed(signal?: { board?: string; revision?: number }) {
    if (!active || offline || recovering || failures) return
    const current = state.value
    const revision = current && signal?.board === current.board.id && Number.isSafeInteger(signal.revision)
      ? signal.revision! : Infinity
    if (eventTimer) {
      notifiedRevision = Math.max(notifiedRevision, revision)
      return
    }
    if (current && signal?.board === current.board.id && Number.isSafeInteger(signal.revision)) {
      if (signal.revision! <= current.revision) return
      // A broadcast can arrive on either side of the author's write response.
      if (pending) {
        const generation = epoch
        void pending.then(() => { if (generation === epoch) changed(signal) })
        return
      }
    }
    if (document.hidden) {
      sceneDue = Date.now()
      return
    }
    // A local refresh consumes any notifications queued before it starts.
    notifiedRevision = revision
    eventTimer = window.setTimeout(() => {
      eventTimer = 0
      if (!state.value || state.value.revision < notifiedRevision) void refresh()
    }, 80)
  }
  function refresh() {
    if (offline || !active) return
    if (recovering && Date.now() < sceneDue) return scheduleScene()
    clearTimeout(eventTimer)
    eventTimer = 0
    clearTimeout(sceneTimer)
    sceneDue = Infinity
    if (pending) {
      dirty = true
      return pending
    }
    pending = readChanges()
    return pending
  }
  function applyDelta(prev: State, result: any) {
    const { delta, ...base } = result
    const { sameTerrain, ...fields } = delta
    const scene = {
      ...fields,
      ...(sameTerrain ? { terrain: prev.scene.terrain } : {}),
      pieces: merge(prev.scene.pieces, delta.pieces),
      marks: merge(prev.scene.marks, delta.marks),
    }
    state.value = { ...prev, ...base, mask: base.mask ?? prev.mask, edges: base.edges ?? prev.edges, scene }
  }
  async function readChanges() {
    do {
      dirty = false
      const generation = epoch
      try {
        const prev = recovering ? undefined : state.value
        const request = {
          op: 'read',
          paged: true,
          preview,
          revision: prev?.revision,
          catalogRevision: prev?.catalogRevision,
          libraryManager: prev?.libraryManager,
          full: prev && prev.gm && !prev.preview,
        }
        let result = await call(request)
        if (result.page) {
          let json = result.page
          while (result.next && generation === epoch) {
            result = await call({ ...request, offset: result.next, stamp: result.stamp })
            if (!result.page) throw Error('场景已变更，请刷新')
            json += result.page
          }
          if (generation !== epoch) continue
          result = JSON.parse(json)
        }
        if (result.scene) result.scene = unpackScene(result.scene)
        if (generation !== epoch) continue
        const { delta, unchanged, ...base } = result
        if (prev && delta) applyDelta(prev, result)
        else state.value = unchanged ? { ...prev, ...base } : base
        if (prev?.revision !== result.revision || prev?.board.id !== result.board.id ||
          prev?.gm !== result.gm || prev?.preview !== result.preview)
          resetLive()
        connected.value = true
        recovering = false
        failures = 0
        syncError.value = ''
        if (sceneDue === Infinity) sceneDue = Date.now() + jitter(120000)
      } catch (e: any) {
        if (generation !== epoch) continue
        dirty = false
        clearTimeout(eventTimer)
        eventTimer = 0
        recovering = false
        if (recover(e)) continue
        if (['PERMISSION_DENIED', 'CAPABILITY_DENIED', 'CONFIG_REQUIRED', 'SESSION_EXPIRED', 'CONTEXT_CHANGED'].includes(e?.code)) {
          state.value = undefined
          resetLive()
        }
        failures = 0
        syncError.value = ''
        sceneDue = Date.now() + 20000
        connected.value = false
        tell(e)
      }
    } while (dirty && active && !offline)
    pending = undefined
    scheduleScene()
  }
  // One in-flight fallback call; replace stale pointer positions while waiting.
  function flushFrames() {
    if (sending || frameTimer || !queued.size || closed || offline) return
    const [key, payload] = queued.entries().next().value!
    queued.delete(key)
    sending = true
    const generation = epoch
    void client.backend.call('vtt.frame', payload).catch((error: any) => {
      if (generation === epoch && !offline && !closed && error?.code !== 'WS_OFFLINE' && !recover(error)) tell(error)
    }).finally(() => {
      sending = false
      if (!closed) frameTimer = window.setTimeout(() => {
        frameTimer = 0
        flushFrames()
      }, 50)
    })
  }
  function send(data: any) {
    const current = state.value
    if (!current || !current.canEdit || current.preview || closed || offline || recovering) return
    const payload = JSON.parse(JSON.stringify({ ...data, board: current.board.id, revision: current.revision }))
    const key = data.kind || data.op
    if (rpcFrames) {
      queued.set(key, payload)
      flushFrames()
      return
    }
    const generation = epoch
    void client.realtime.send('vtt', payload, key).catch(error => {
      if (generation !== epoch || offline || closed) return
      if (/unknown method\s+realtime\.send/i.test(error?.message || String(error))) {
        rpcFrames = true
        if (state.value && state.value.board.id === payload.board && state.value.revision === payload.revision) {
          queued.set(key, payload)
          flushFrames()
        }
        return
      }
      if (!offline && !closed && error?.code !== 'WS_OFFLINE' && !recover(error)) tell(error)
    })
  }
  async function update(data: any) {
    try {
      const prev = state.value, generation = epoch
      const base = data.op === 'batch' && data.gesture && prev && !prev.preview && !preview
        ? { revision: prev.revision, catalogRevision: prev.catalogRevision, uid: prev.uid, gm: prev.gm,
            libraryManager: prev.libraryManager, canEdit: prev.canEdit } : undefined
      const result = await call(base ? { ...data, base } : data)
      if (generation !== epoch) return
      if (base && prev && result.change && state.value === prev && !pending && result.revision > prev.revision) {
        applyDelta(prev, { ...result.change, revision: result.revision })
        resetLive()
      } else await refresh()
      return result
    } catch (e) {
      if (recovering) return
      tell(e)
      await refresh()
    }
  }
  async function online() {
    if (offline || !active) return
    clearTimeout(memberTimer)
    membersDue = Infinity
    const current = client
    try {
      const online = await client.members.list({ scope: 'online' })
      if (current !== client || offline || !active) return
      members.value = online.map(m => ({ ...m, avatar: avatarURL(m.avatar) }))
    } catch {
      if (current !== client || offline || !active) return
      members.value = []
    }
    membersDue = Date.now() + jitter(300000)
    scheduleMembers()
  }
  async function start() {
    if (starting || closed) return
    starting = true
    try {
      message.value = ''
      if (recovering && Number.isFinite(sceneDue) && sceneDue > Date.now()) return scheduleScene()
      recovering = false
      syncError.value = ''
      failures = 0
      if (active) {
        await refresh()
        return
      }
      const current = await SealChatEmbed.connect()
      client = current
      if (closed) return client.close()
      active = true
      dialogueClient.value = client
      offline = false
      document.addEventListener('visibilitychange', visibility)
      client.events.on('vtt.changed', changed)
      client.events.on('vtt.notes', (signal: any) => {
        if (signal && typeof signal.doc === 'string' && Number.isSafeInteger(signal.rev))
          noteListeners.forEach((fn) => fn(signal))
      })
      client.realtime.on('vtt', data => receive(data))
      client.realtime.on('vtt', data => receive(data, true), { audience: 'managers' })
      client.members.onChanged(online)
      client.context.onChanged(() => {
        epoch++
        recovering = false
        failures = 0
        syncError.value = ''
        preview = false
        state.value = undefined
        resetLive()
        void refresh()
        void online()
      })
      client.connection.onChanged(status => {
        const disconnected = status?.state !== 'connected'
        if (offline === disconnected) return
        offline = disconnected
        epoch++
        resetLive()
        if (offline) {
          pause()
          connected.value = false
          members.value = []
        } else {
          if (message.value === 'WS_OFFLINE') message.value = ''
          void refresh()
          void online()
        }
      })
      client.session.onClosed(() => {
        if (closed || current !== client) return
        epoch++
        active = false
        dialogueClient.value = undefined
        recovering = false
        pause()
        syncError.value = ''
        clearTimeout(timer)
        connected.value = false
        state.value = undefined
        resetLive()
        message.value = '连接已关闭'
      })
      await refresh()
      void online()
    } catch (e) {
      tell(e)
    } finally {
      starting = false
    }
  }
  function stop() {
    dialogueClient.value = undefined
    closed = true
    active = false
    epoch++
    pause()
    document.removeEventListener('visibilitychange', visibility)
    resetLive()
    clearTimeout(timer)
    client?.close()
  }
  async function upload(file: File) {
    try {
      return await client.attachments.uploadImage(file, { filename: file.name })
    } catch (e: any) {
      if (/NOT_EMULATED|NOT_SUPPORTED|not emulated/i.test(`${e?.code} ${e?.message}`))
        throw Error('本地 Dev Host 未模拟图片上传，请在 SealChat 实例中验证')
      throw e
    }
  }
  return {
    dialogueClient,
    subscribeRoles,
    state,
    live,
    members,
    message,
    syncError,
    connected,
    call,
    send,
    cancelDrag() {
      queued.delete('drag')
      client?.realtime.cancel('vtt', 'drag')
    },
    // Notebook RPC. Signals only say which page moved to which revision.
    notes: (data: any) => client.backend.call<any>('notes', JSON.parse(JSON.stringify(data))),
    onNotes(fn: (signal: { doc: string; rev: number }) => void) {
      noteListeners.add(fn)
      return () => noteListeners.delete(fn)
    },
    update,
    start,
    stop,
    upload,
    tell,
    refresh,
    togglePreview() {
      preview = !preview
      resetLive()
      epoch++
      void refresh()
    },
  }
}
