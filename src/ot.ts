// Plain-text operational transform shared by the notebook worker and clients.
// An operation is a list of components: n > 0 keeps n code units, n < 0 deletes -n,
// and a string inserts it. Lengths are UTF-16 units on both sides (Goja and browsers).
// The server orders every edit; a client transforms its unconfirmed edits against
// the edits it missed, so no one ever holds an edit lock.
export type Op = (number | string)[]

const isRetain = (c: unknown): c is number => typeof c === 'number' && c > 0
const isDelete = (c: unknown): c is number => typeof c === 'number' && c < 0
const isInsert = (c: unknown): c is string => typeof c === 'string'

function retain(ops: Op, n: number) {
  if (n <= 0) return
  const last = ops.length - 1
  if (isRetain(ops[last])) (ops[last] as number) += n
  else ops.push(n)
}
function insert(ops: Op, s: string) {
  if (!s) return
  const last = ops.length - 1
  if (isInsert(ops[last])) ops[last] += s
  else if (isDelete(ops[last])) {
    // Keep inserts before deletes so equal edits have one canonical form.
    if (isInsert(ops[last - 1])) ops[last - 1] += s
    else {
      ops.push(ops[last])
      ops[last] = s
    }
  } else ops.push(s)
}
function remove(ops: Op, n: number) {
  n = Math.abs(n)
  if (!n) return
  const last = ops.length - 1
  if (isDelete(ops[last])) (ops[last] as number) -= n
  else ops.push(-n)
}

export function baseLength(op: Op) {
  let n = 0
  for (const c of op) if (typeof c === 'number') n += Math.abs(c)
  return n
}
export function targetLength(op: Op) {
  let n = 0
  for (const c of op) n += isRetain(c) ? c : isInsert(c) ? c.length : 0
  return n
}
export const isNoop = (op: Op | null | undefined) => !op || op.every(isRetain)

export function valid(op: unknown, maxParts = 4000): op is Op {
  return (
    Array.isArray(op) &&
    op.length <= maxParts &&
    op.every((c) => (typeof c === 'number' ? Number.isSafeInteger(c) && c !== 0 : typeof c === 'string' && c.length > 0))
  )
}

export function apply(text: string, op: Op) {
  if (baseLength(op) !== text.length) throw Object.assign(new Error('编辑与文本长度不符'), { code: 'INVALID_PARAMS' })
  const out: string[] = []
  let i = 0
  for (const c of op) {
    if (isRetain(c)) {
      out.push(text.slice(i, i + c))
      i += c
    } else if (isInsert(c)) out.push(c)
    else i -= c as number
  }
  return out.join('')
}

// a then b, as one operation.
export function compose(a: Op, b: Op): Op {
  if (targetLength(a) !== baseLength(b)) throw new Error('compose length mismatch')
  const out: Op = []
  let i = 0,
    j = 0
  let x = a[i++],
    y = b[j++]
  for (;;) {
    if (x === undefined && y === undefined) break
    if (isDelete(x)) {
      remove(out, x)
      x = a[i++]
      continue
    }
    if (isInsert(y)) {
      insert(out, y)
      y = b[j++]
      continue
    }
    if (x === undefined || y === undefined) throw new Error('compose length mismatch')
    if (isRetain(x) && isRetain(y)) {
      const n = Math.min(x, y)
      retain(out, n)
      x = x > n ? x - n : a[i++]
      y = y > n ? y - n : b[j++]
    } else if (isInsert(x) && isDelete(y)) {
      const n = Math.min(x.length, -y)
      x = x.length > n ? x.slice(n) : a[i++]
      y = -y > n ? y + n : b[j++]
    } else if (isInsert(x) && isRetain(y)) {
      const n = Math.min(x.length, y)
      insert(out, x.slice(0, n))
      x = x.length > n ? x.slice(n) : a[i++]
      y = y > n ? y - n : b[j++]
    } else if (isRetain(x) && isDelete(y)) {
      const n = Math.min(x, -y)
      remove(out, n)
      x = x > n ? x - n : a[i++]
      y = -y > n ? y + n : b[j++]
    } else throw new Error('compose failed')
  }
  return out
}

// Both apply to the same text. Returns [a', b'] so a·b' equals b·a'.
// Inserts at the same position put a's text first.
export function transform(a: Op, b: Op): [Op, Op] {
  if (baseLength(a) !== baseLength(b)) throw new Error('transform length mismatch')
  const pa: Op = [],
    pb: Op = []
  let i = 0,
    j = 0
  let x = a[i++],
    y = b[j++]
  for (;;) {
    if (x === undefined && y === undefined) break
    if (isInsert(x)) {
      insert(pa, x)
      retain(pb, x.length)
      x = a[i++]
      continue
    }
    if (isInsert(y)) {
      retain(pa, y.length)
      insert(pb, y)
      y = b[j++]
      continue
    }
    if (x === undefined || y === undefined) throw new Error('transform length mismatch')
    const lx = Math.abs(x as number),
      ly = Math.abs(y as number),
      n = Math.min(lx, ly)
    if (isRetain(x) && isRetain(y)) {
      retain(pa, n)
      retain(pb, n)
    } else if (isDelete(x) && isRetain(y)) remove(pa, n)
    else if (isRetain(x) && isDelete(y)) remove(pb, n)
    // Both deleted the same text: nothing left to do on either side.
    x = lx > n ? (x as number) + (isDelete(x) ? n : -n) : a[i++]
    y = ly > n ? (y as number) + (isDelete(y) ? n : -n) : b[j++]
  }
  return [pa, pb]
}

const high = (s: string, i: number) => {
  const c = s.charCodeAt(i)
  return c >= 0xd800 && c <= 0xdbff
}
// One replace hunk turning `from` into `to`. Never splits a surrogate pair.
export function diff(from: string, to: string): Op {
  const max = Math.min(from.length, to.length)
  let p = 0
  while (p < max && from.charCodeAt(p) === to.charCodeAt(p)) p++
  if (p > 0 && high(from, p - 1)) p--
  let s = 0
  while (s < max - p && from.charCodeAt(from.length - 1 - s) === to.charCodeAt(to.length - 1 - s)) s++
  if (s > 0 && from.length - s > p && high(from, from.length - s - 1)) s--
  const ops: Op = []
  retain(ops, p)
  insert(ops, to.slice(p, to.length - s))
  remove(ops, from.length - p - s)
  retain(ops, s)
  return ops
}

// Where a caret moves when op is applied around it.
export function transformIndex(op: Op, index: number) {
  let left = index,
    next = index
  for (const c of op) {
    if (isRetain(c)) left -= c
    else if (isInsert(c)) {
      if (left > 0) next += c.length
    } else {
      next -= Math.min(Math.max(left, 0), -(c as number))
      left += c as number
    }
    if (left < 0) break
  }
  return next
}
