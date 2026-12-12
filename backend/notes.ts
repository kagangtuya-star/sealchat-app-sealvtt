// Shared notebook: three plain-Markdown documents per channel, edited without locks.
//   pl — every channel member reads; members who may post write.
//   gm — world or channel managers only.
//   me — one private page per user, never sent to anyone else.
// Edits are OT operations. The stored document is the commit point; its CAS retry
// gives concurrent pushes a single order, and each push is transformed against the
// entries it missed. Events carry only `{ doc, rev }`; content is always pulled through
// the permission check, so GM and private text never travels in a broadcast.
import { apply, baseLength, isNoop, transform, valid, type Op } from '../src/ot.ts'
import { allow, requireThat } from './actions.ts'
import type { ChannelAppBackendContext, SealChatBackendApi } from '@sealchat/channel-app-sdk'

declare const sealchat: SealChatBackendApi
const db = sealchat.storage

type Entry = { rev: number; id: string; user: string; at: number; op: Op }
type Note = { rev: number; text: string; log: Entry[]; user: string; at: number }
export type NotePrefs = { bg: string; color: string; opacity: number; size: number; width: number; open: boolean }

// Conservative UTF-8 estimate, as the scene store uses.
const bytes = (s: string) => s.replace(/[^\x00-\x7f]/g, 'xxx').length
const TEXT_LIMIT = 36000
const DOC_LIMIT = 60000
export const notePrefs = (): NotePrefs => ({ bg: '#171d1c', color: '#e8efed', opacity: 0.94, size: 14, width: 360, open: false })
const color = (v: unknown) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)
const within = (v: unknown, lo: number, hi: number) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi

function keyFor(doc: unknown, channel: string, user: string, gm: boolean, write: boolean, canEdit: boolean) {
  requireThat(doc === 'pl' || doc === 'gm' || doc === 'me', 'INVALID_PARAMS', '未知笔记分区')
  if (doc === 'gm') allow(gm)
  if (doc === 'pl' && write) allow(canEdit)
  return doc === 'me' ? `note:${channel}:me:${user}` : `note:${channel}:${doc}`
}
const empty = (): Note => ({ rev: 0, text: '', log: [], user: '', at: 0 })
const meta = (n: Note) => ({ rev: n.rev, user: n.user, at: n.at })

// Keep the newest entries that fit beside the text. Clients behind the oldest one resync.
function trim(note: Note) {
  let size = bytes(JSON.stringify({ ...note, log: [] }))
  const sizes = note.log.map((e) => bytes(JSON.stringify(e)) + 1)
  let keep = note.log.length
  while (keep > 0 && size + sizes[keep - 1] < DOC_LIMIT) size += sizes[--keep]
  note.log = note.log.slice(keep)
}
const since = (note: Note, rev: number) => note.log.filter((e) => e.rev > rev)
// The log covers `rev` when every later entry is still present.
const covers = (note: Note, rev: number) =>
  rev === note.rev || (note.log.length > 0 && note.log[0].rev <= rev + 1)

async function push(key: string, input: any, user: string) {
  const { rev, edit: op, id } = input
  requireThat(Number.isSafeInteger(rev) && rev >= 0 && valid(op) && typeof id === 'string' && id.length > 0 && id.length <= 64)
  requireThat(bytes(JSON.stringify(op)) < 48000, 'NOTE_FULL', '单次修改过大')
  for (let attempt = 0; attempt < 8; attempt++) {
    const doc = await db.get<Note>(key)
    const note = doc?.value || empty()
    requireThat(rev <= note.rev, 'INVALID_PARAMS', '版本无效')
    // A retried push that already landed only needs its acknowledgement again.
    const landed = note.log.find((e) => e.id === id && e.user === user)
    if (landed)
      return { ...meta(note), rev: landed.rev, ops: note.log.filter((e) => e.rev > rev && e.rev < landed.rev), changed: false }
    requireThat(covers(note, rev), 'NOTE_RESYNC', '笔记已被大量修改，正在重新同步')
    const missed = since(note, rev)
    let mine = op as Op
    requireThat(baseLength(mine) === (missed.length ? baseLength(missed[0].op) : note.text.length),
      'INVALID_PARAMS', '编辑与文本长度不符')
    for (const e of missed) mine = transform(mine, e.op)[0]
    if (isNoop(mine)) return { ...meta(note), ops: missed, changed: false }
    const text = apply(note.text, mine)
    requireThat(bytes(text) <= TEXT_LIMIT || text.length <= note.text.length, 'NOTE_FULL', '笔记已满，请精简内容')
    const at = Date.now()
    const next: Note = { rev: note.rev + 1, text, user, at, log: [...note.log, { rev: note.rev + 1, id, user, at, op: mine }] }
    trim(next)
    try {
      await db.set(key, next, { ifRevision: doc?.revision ?? 0 })
    } catch (e: any) {
      if (e?.code === 'REVISION_CONFLICT') continue
      throw e
    }
    return { ...meta(next), ops: missed, changed: true }
  }
  requireThat(false, 'RUNTIME_BUSY', '笔记正忙，请稍后重试')
}

export async function notes(ctx: ChannelAppBackendContext, input: any) {
  const actor = ctx.executionUser
  requireThat(actor?.id && ctx.channelId, 'USER_CONTEXT_REQUIRED', '需要频道会话')
  requireThat(typeof actor.canManageWorld === 'boolean' && typeof actor.canManageChannel === 'boolean' &&
    typeof actor.canSendMessage === 'boolean', 'CONFIG_REQUIRED', '请检查服务器版本及后端 permissions.read 授权')
  const user = actor.id, channel = ctx.channelId
  const gm = actor.canManageWorld || actor.canManageChannel
  const canEdit = gm || actor.canSendMessage
  const op = input?.op
  // Appearance is personal and follows the user across channels of this instance.
  if (op === 'prefs' || op === 'savePrefs') {
    const key = `noteprefs:${user}`
    if (op === 'prefs') return { gm, canEdit, prefs: { ...notePrefs(), ...((await db.get<NotePrefs>(key))?.value || {}) } }
    const p = input.prefs
    requireThat(p && color(p.bg) && color(p.color) && within(p.opacity, 0.2, 1) && within(p.size, 11, 22) &&
      within(p.width, 260, 900) && typeof p.open === 'boolean')
    const prefs: NotePrefs = { bg: p.bg, color: p.color, opacity: p.opacity, size: p.size, width: Math.round(p.width), open: p.open }
    await db.set(key, prefs)
    return { prefs }
  }
  if (op === 'pull') {
    const key = keyFor(input.doc, channel, user, gm, false, canEdit)
    const note = (await db.get<Note>(key))?.value || empty()
    const from = input.since
    const write = input.doc === 'pl' ? canEdit : true
    if (Number.isSafeInteger(from) && from >= 0 && from <= note.rev && covers(note, from))
      return { ...meta(note), canEdit: write, ops: since(note, from) }
    return { ...meta(note), canEdit: write, text: note.text, reset: true }
  }
  requireThat(op === 'push', 'INVALID_PARAMS', '未知操作')
  const key = keyFor(input.doc, channel, user, gm, true, canEdit)
  const { changed, ...result } = (await push(key, input, user))!
  if (changed) {
    const signal = { doc: input.doc, rev: result.rev }
    if (input.doc === 'me') await sealchat.events.publishTo(user, 'vtt.notes', signal)
    else await sealchat.events.publishChannel('vtt.notes', signal)
  }
  return result
}
