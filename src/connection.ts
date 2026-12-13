import { ref, shallowRef } from 'vue'
import { SealChatEmbed, type ChannelEmbedClient } from '@sealchat/channel-app-sdk'
import { unpackMask, type State, type Mark, type Piece, type Point } from './model'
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
  const connected = ref(false)
  let client: ChannelEmbedClient
  let timer = 0,
    heartbeat = 0,
    expiry = 0,
    dirty = false,
    offline = false,
    preview = false,
    closed = false
  let epoch = 0, animation = 0
  type Pose = Point & { size?: number }
  type Motion = { id: string; user: string; point: Pose; from: Pose; target: Pose; at: number; until: number }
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
      const t = Math.min(1, (now - m.at) / 55)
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
    if (frame.lighting && current.mask) {
      lighting = { mask: unpackMask(frame.lighting, current.mask.length), edges: frame.edges, until: now + 1200, user: frame.user }
    } else if (frame.moving?.length === 0 && lighting?.user === frame.user) lighting = undefined
    else if (current.uid === frame.user) return
    if (frame.moving) {
      const ids = new Set(frame.moving.map((m: any) => m.id))
      for (const [id, m] of motion) if (m.user === frame.user && !ids.has(id)) motion.delete(id)
      for (const { id, point } of frame.moving) {
        const from = motion.get(id)?.point || current.scene.pieces.find(p => p.id === id)
        if (from) motion.set(id, { id, user: frame.user, point: from, from, target: point, at: now, until: now + 1200 })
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
  // MessagePort cannot clone Vue proxies; only RPC data (never files) is JSON.
  const call = (data: any) =>
    client.backend.call<any>('vtt', JSON.parse(JSON.stringify({ board: state.value?.board.id, ...data })))
  let pending: Promise<void> | undefined
  function refresh() {
    if (offline || closed) return
    if (pending) {
      dirty = true
      return pending
    }
    pending = readChanges()
    return pending
  }
  async function readChanges() {
    do {
      dirty = false
      const generation = epoch
      try {
        const prev = state.value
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
        if (prev && delta) {
          const scene = {
            ...delta,
            pieces: merge(prev.scene.pieces, delta.pieces),
            marks: merge(prev.scene.marks, delta.marks),
          }
          state.value = { ...prev, ...base, mask: base.mask ?? prev.mask, edges: base.edges ?? prev.edges, scene }
        } else state.value = unchanged ? { ...prev, ...base } : base
        if (prev?.revision !== result.revision || prev?.board.id !== result.board.id ||
          prev?.gm !== result.gm || prev?.preview !== result.preview)
          resetLive()
        connected.value = true
      } catch (e: any) {
        if (generation !== epoch) continue
        if (['PERMISSION_DENIED', 'CAPABILITY_DENIED', 'CONFIG_REQUIRED', 'SESSION_EXPIRED', 'CONTEXT_CHANGED'].includes(e?.code)) {
          state.value = undefined
          resetLive()
        }
        connected.value = false
        tell(e)
      }
    } while (dirty && !closed && !offline)
    pending = undefined
  }
  // One in-flight fallback call; replace stale pointer positions while waiting.
  function flushFrames() {
    if (sending || frameTimer || !queued.size || closed || offline) return
    const [key, payload] = queued.entries().next().value!
    queued.delete(key)
    sending = true
    void client.backend.call('vtt.frame', payload).catch((error: any) => {
      if (!offline && !closed && error?.code !== 'WS_OFFLINE') tell(error)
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
    if (!current || !current.canEdit || current.preview || closed || offline) return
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
      if (!offline && !closed && error?.code !== 'WS_OFFLINE') tell(error)
    })
  }
  async function update(data: any) {
    try {
      const result = await call(data)
      await refresh()
      return result
    } catch (e) {
      tell(e)
      await refresh()
    }
  }
  async function online() {
    if (offline || closed) return
    try {
      const online = await client.members.list({ scope: 'online' })
      members.value = online.map(m => ({ ...m, avatar: avatarURL(m.avatar) }))
    } catch {
      members.value = []
    }
  }
  async function start() {
    try {
      clearInterval(heartbeat)
      const current = await SealChatEmbed.connect()
      client = current
      if (closed) return client.close()
      client.events.on('vtt.changed', refresh)
      client.events.on('vtt.notes', (signal: any) => {
        if (signal && typeof signal.doc === 'string' && Number.isSafeInteger(signal.rev))
          noteListeners.forEach((fn) => fn(signal))
      })
      client.realtime.on('vtt', data => receive(data))
      client.realtime.on('vtt', data => receive(data, true), { audience: 'managers' })
      client.members.onChanged(online)
      client.context.onChanged(() => {
        epoch++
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
        connected.value = false
        state.value = undefined
        resetLive()
        clearInterval(heartbeat)
        message.value = '连接已关闭'
      })
      await refresh()
      void online()
      heartbeat = window.setInterval(() => {
        void refresh()
        void online()
      }, 20000)
    } catch (e) {
      tell(e)
    }
  }
  function stop() {
    closed = true
    clearInterval(heartbeat)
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
    state,
    live,
    members,
    message,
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
