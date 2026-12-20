export type Line = { id: string; text: string; at: number }
export type Speech = { lines: Line[]; until: number }
export type Queue = Speech[]

const duration = (lines: Line[]) => Math.min(12000, 3000 + lines.reduce((n, l) => n + Array.from(l.text).length * 115, 0))

export function advance(queue: Queue, now: number) {
  if (queue.length && queue[0].until <= now) {
    queue.shift()
    while (queue.length && now - queue[0].lines[0].at > 15000) queue.shift()
    if (queue.length) queue[0].until = now + duration(queue[0].lines)
  }
}

export function enqueue(queue: Queue, line: Line) {
  advance(queue, line.at)
  const last = queue.at(-1)
  if (last && line.at - last.lines.at(-1)!.at <= 800 && last.lines.length < 3 &&
      last.lines.reduce((n, l) => n + l.text.length, line.text.length) <= 72) {
    last.lines.push(line)
    if (last === queue[0]) last.until = line.at + duration(last.lines)
    return
  }
  if (queue.length >= 4) queue.splice(1, 1)
  queue.push({ lines: [line], until: queue.length ? 0 : line.at + duration([line]) })
}

export function revise(queue: Queue, id: string, text: string, now: number) {
  for (const [index, speech] of queue.entries()) {
    const i = speech.lines.findIndex(line => line.id === id)
    if (i < 0) continue
    if (text) speech.lines[i].text = text
    else speech.lines.splice(i, 1)
    if (!speech.lines.length) {
      if (index) queue.splice(index, 1)
      else { speech.until = now; advance(queue, now) }
    }
    return
  }
}

type Rect = { x: number; y: number; w: number; h: number }
export function placeBubble(x: number, top: number, bottom: number, w: number, h: number,
  width: number, height: number, occupied: Rect[], tokens: Rect[] = []):
  { x: number; y: number; below: boolean; tip: number; tail: number } | undefined {
  const left = Math.max(8, Math.min(x - w / 2, width - w - 8))
  const obstacles = tokens.length ? occupied.concat(tokens) : occupied
  const slots = [{ below: false, y: top - 14 - h }, { below: true, y: bottom + 14 }]
  for (const r of occupied) {
    if (r.y - h - 8 < top - 14 - h && top - r.y < 80) slots.push({ below: false, y: r.y - h - 8 })
    if (r.y + r.h + 8 > bottom + 14 && r.y + r.h - bottom < 80) slots.push({ below: true, y: r.y + r.h + 8 })
  }
  for (const { below, y } of slots) {
    if (y < 8 || y + h > height - 8) continue
    const nearby = obstacles.filter(r => y < r.y + r.h + 6 && y + h + 6 > r.y && r.x < x + w + 36 && r.x + r.w > x - w - 36)
    const candidates = [left, ...nearby.flatMap(r => [r.x - w - 8, r.x + r.w + 8])]
    for (const px of candidates.sort((a, b) => Math.abs(a - left) - Math.abs(b - left))) {
      if (px < 8 || px + w > width - 8 || x < px - 28 || x > px + w + 28) continue
      if (nearby.some(r => px < r.x + r.w + 6 && px + w + 6 > r.x)) continue
      occupied.push({ x: px, y, w, h })
      return { x: px, y, below, tip: x - px, tail: (below ? y - bottom : top - y - h) - 2 }
    }
  }
  if (tokens.length) return placeBubble(x, top, bottom, w, h, width, height, occupied)
}
