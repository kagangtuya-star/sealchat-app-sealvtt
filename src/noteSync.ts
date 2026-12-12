import { reactive } from 'vue'
import { apply, compose, diff, isNoop, transform, type Op } from './ot'

export type NoteDoc = 'pl' | 'gm' | 'me'
type Entry = { rev: number; op: Op }
type Hooks = {
  // Called after a remote edit changed `text`; `op` maps old local positions to new ones.
  remote(op: Op): void
  error(e: any): void
  composing(): boolean
}
const TRANSIENT = ['TIMEOUT', 'WS_OFFLINE', 'RUNTIME_BUSY', 'INTERNAL_ERROR', 'BACKEND_TIMEOUT', 'BACKEND_UNAVAILABLE']
// Matches the worker's limit; the worker still enforces it.
export const NOTE_LIMIT = 36000
export const noteBytes = (s: string) => s.replace(/[^\x00-\x7f]/g, 'xxx').length
const newId = () => `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`

// One notebook page. `base` is the server text at `rev`. Local edits not yet sent sit in
// `buffer`; one sent edit at a time waits in `outstanding` until the worker orders it.
export function notePage(doc: NoteDoc, call: (data: any) => Promise<any>, hooks: Hooks) {
  const state = reactive({
    text: '',
    rev: 0,
    latest: 0,
    loaded: false,
    canEdit: doc !== 'pl',
    user: '',
    at: 0,
    dirty: false,
    offline: false,
    full: false,
  })
  let base = ''
  let buffer: Op | null = null
  let outstanding: Op | null = null
  let outId = ''
  let running = false,
    again = false,
    poll = false,
    reset = false,
    discard = false,
    closed = false
  let flushTimer = 0,
    retryTimer = 0
  const mark = () => {
    state.dirty = !!(buffer || outstanding)
    state.full = noteBytes(state.text) > NOTE_LIMIT
  }
  function setText(next: string, op: Op) {
    state.text = next
    mark()
    hooks.remote(op)
  }
  // A remote entry arrives while `outstanding` is empty.
  function remote(op: Op) {
    let mine = op
    if (buffer) [buffer, mine] = transform(buffer, op)
    if (isNoop(buffer)) buffer = null
    base = apply(base, op)
    setText(apply(state.text, mine), mine)
  }
  // The log no longer reaches our revision: merge both sides against the last common text.
  function resync(text: string, rev: number, drop: boolean) {
    if (!state.loaded || drop) {
      buffer = outstanding = null
      base = text
      setText(text, diff(state.text, text))
    } else {
      const [ours, theirs] = transform(diff(base, state.text), diff(base, text))
      base = text
      outstanding = null
      buffer = isNoop(ours) ? null : ours
      setText(apply(state.text, theirs), theirs)
    }
    state.rev = rev
    state.loaded = true
  }
  async function pull() {
    const res = await call({ op: 'pull', doc, since: state.loaded && !reset && !discard ? state.rev : undefined })
    if (closed) return false
    const drop = discard
    reset = poll = discard = false
    state.canEdit = !!res.canEdit
    if (res.reset) resync(res.text, res.rev, drop)
    else
      for (const e of res.ops as Entry[]) {
        if (e.rev <= state.rev) continue
        remote(e.op)
        state.rev = e.rev
      }
    Object.assign(state, { user: res.user, at: res.at })
    state.latest = Math.max(state.latest, state.rev)
    mark()
    return state.latest > state.rev || (!!buffer && state.canEdit && !state.full)
  }
  async function push() {
    if (!outstanding) {
      outstanding = buffer
      buffer = null
      outId = newId()
    }
    const from = state.rev
    const res = await call({ op: 'push', doc, rev: from, edit: outstanding, id: outId })
    if (closed) return false
    for (const e of res.ops as Entry[]) {
      if (e.rev <= from) continue
      let op: Op
      ;[outstanding, op] = transform(outstanding!, e.op)
      if (buffer) [buffer, op] = transform(buffer, op)
      if (isNoop(buffer)) buffer = null
      base = apply(base, e.op)
      setText(apply(state.text, op), op)
    }
    base = apply(base, outstanding!)
    outstanding = null
    state.rev = res.rev
    Object.assign(state, { user: res.user, at: res.at })
    state.latest = Math.max(state.latest, state.rev)
    mark()
    return !!buffer || state.latest > state.rev
  }
  async function step() {
    if (hooks.composing()) return false
    // Pulling merges entries into `buffer` only, so a sent edit must be settled first.
    if (!state.loaded || reset || discard) return pull()
    if (outstanding || (buffer && state.canEdit && !state.full)) return push()
    if (poll || state.latest > state.rev) return pull()
    return false
  }
  async function sync() {
    clearTimeout(flushTimer)
    if (running) {
      again = true
      return
    }
    running = true
    try {
      let more = true
      while (!closed && (more || again)) {
        again = false
        more = await step()
        state.offline = false
      }
    } catch (e: any) {
      if (closed) return
      if (e?.code === 'NOTE_RESYNC') {
        reset = true
        retryTimer = window.setTimeout(sync, 50)
      } else if (TRANSIENT.includes(e?.code) || !e?.code) {
        state.offline = true
        clearTimeout(retryTimer)
        retryTimer = window.setTimeout(sync, 3000)
      } else {
        // Rejected for good (permission, size, bad edit): fall back to the server text.
        hooks.error(e)
        if (outstanding) {
          outstanding = null
          buffer = null
          discard = true
          retryTimer = window.setTimeout(sync, 50)
        }
      }
    } finally {
      running = false
      mark()
    }
  }
  return {
    state,
    sync,
    edit(next: string) {
      if (next === state.text || !state.loaded) return
      const op = diff(state.text, next)
      buffer = buffer ? compose(buffer, op) : op
      if (isNoop(buffer)) buffer = null
      state.text = next
      mark()
      clearTimeout(flushTimer)
      flushTimer = window.setTimeout(sync, 250)
    },
    // A signal from the worker: someone moved this page to `rev`.
    signal(rev: number, active: boolean) {
      state.latest = Math.max(state.latest, rev)
      if (active && rev > state.rev) void sync()
    },
    refresh() {
      poll = true
      void sync()
    },
    close() {
      closed = true
      clearTimeout(flushTimer)
      clearTimeout(retryTimer)
    },
  }
}
export type NotePage = ReturnType<typeof notePage>
