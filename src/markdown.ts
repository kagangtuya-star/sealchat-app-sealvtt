// Small Markdown renderer for the notebook. Everything is escaped first; only the tags
// built here reach the page. Colored text uses `[文字]{color=#e11d48 bg=#fde047}`.
const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
const safeUrl = (u: string) => (/^(https?:\/\/|mailto:)/i.test(u) ? u : '')
const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i
function readable(hex: string) {
  const h = hex.length === 4 ? hex.replace(/[0-9a-f]/gi, (c) => c + c) : hex
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.55 ? '#1d1a0f' : '#f4f5f4'
}

export function inline(src: string) {
  const kept: string[] = []
  const hold = (html: string) => `\u0000${kept.push(html) - 1}\u0000`
  let s = src.replace(/\u0000/g, '')
  s = s.replace(/(`+)([\s\S]*?[^`])\1(?!`)/g, (_, __, code: string) => hold(`<code>${esc(code)}</code>`))
  s = s.replace(/\\([\\`*_{}[\]()#+\-.!~=|>])/g, (_, c: string) => hold(esc(c)))
  s = esc(s)
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (m, alt: string, url: string) =>
    safeUrl(url) ? hold(`<img src="${url}" alt="${alt}" loading="lazy" referrerpolicy="no-referrer">`) : m)
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, text: string, url: string) =>
    safeUrl(url) ? `<a href="${url}" target="_blank" rel="noopener noreferrer">${text}</a>` : m)
  s = s.replace(/\[([^\]]+)\]\{([^}]*)\}/g, (m, text: string, attrs: string) => {
    const style: string[] = []
    let fg = '',
      bg = ''
    for (const [, key, value] of attrs.matchAll(/(color|bg)\s*=\s*(#[0-9a-fA-F]+)/g))
      if (HEX.test(value)) key === 'bg' ? (bg = value) : (fg = value)
    if (fg) style.push(`color:${fg}`)
    if (bg) style.push(`background-color:${bg}`)
    // A background alone keeps text readable against it.
    if (bg && !fg) style.push(`color:${readable(bg)}`)
    return style.length ? `<span${bg ? ' class="tint"' : ''} style="${style.join(';')}">${text}</span>` : m
  })
  s = s
    .replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, '<strong>$1</strong>')
    .replace(/__(?=\S)([\s\S]*?\S)__/g, '<strong>$1</strong>')
    .replace(/\*(?=\S)([^*]*?\S)\*/g, '<em>$1</em>')
    .replace(/(^|[^\w])_(?=\S)([^_]*?\S)_(?!\w)/g, '$1<em>$2</em>')
    .replace(/~~(?=\S)([\s\S]*?\S)~~/g, '<del>$1</del>')
    .replace(/==(?=\S)([\s\S]*?\S)==/g, '<mark>$1</mark>')
  while (s.includes('\u0000')) s = s.replace(/\u0000(\d+)\u0000/g, (_, i) => kept[Number(i)])
  return s.replace(/\n/g, '<br>')
}

const LIST = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/
const FENCE = /^ {0,3}(```|~~~)/
const HEADING = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/
const RULE = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/
const QUOTE = /^ {0,3}>/
const ALIGN = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/
const isTable = (lines: string[], i: number) =>
  lines[i].includes('|') && i + 1 < lines.length && lines[i + 1].includes('|') && ALIGN.test(lines[i + 1])
const starts = (lines: string[], i: number) =>
  FENCE.test(lines[i]) || HEADING.test(lines[i]) || RULE.test(lines[i]) || QUOTE.test(lines[i]) ||
  LIST.test(lines[i]) || isTable(lines, i)

// `offset` maps local lines back to the source so task boxes can be toggled; null disables it.
function list(lines: string[], i: number, offset: number | null): [string, number] {
  const first = lines[i].match(LIST)!
  const indent = first[1].length
  const ordered = /\d/.test(first[2])
  const items: string[] = []
  while (i < lines.length) {
    const m = lines[i].match(LIST)
    if (!m || m[1].length < indent) break
    if (m[1].length > indent) {
      const [html, next] = list(lines, i, offset)
      if (items.length) items[items.length - 1] += html
      else items.push(html)
      i = next
      continue
    }
    if (/\d/.test(m[2]) !== ordered) break
    let content = m[3]
    let box = ''
    const task = content.match(/^\[([ xX])\](?:\s+([\s\S]*))?$/)
    if (task) {
      const line = offset === null ? '' : ` data-line="${offset + i}"`
      box = `<input type="checkbox"${line}${task[1] === ' ' ? '' : ' checked'}${offset === null ? ' disabled' : ''}>`
      content = task[2] || ''
    }
    i++
    while (i < lines.length && lines[i].trim() && !LIST.test(lines[i]) && /^\s{2,}/.test(lines[i]))
      content += '\n' + lines[i++].trim()
    items.push(`<li${box ? ' class="task"' : ''}>${box}${inline(content)}`)
  }
  const start = ordered && parseInt(first[2]) !== 1 ? ` start="${parseInt(first[2])}"` : ''
  const tag = ordered ? 'ol' : 'ul'
  return [`<${tag}${start}>${items.map((x) => x + '</li>').join('')}</${tag}>`, i]
}

function table(lines: string[], i: number): [string, number] {
  const cells = (l: string) => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim())
  const head = cells(lines[i])
  const align = cells(lines[i + 1]).map((c) =>
    c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : c.startsWith(':') ? 'left' : '')
  const cell = (tag: string, text: string, k: number) =>
    `<${tag}${align[k] ? ` style="text-align:${align[k]}"` : ''}>${inline(text)}</${tag}>`
  let html = `<table><thead><tr>${head.map((c, k) => cell('th', c, k)).join('')}</tr></thead><tbody>`
  i += 2
  while (i < lines.length && lines[i].trim() && lines[i].includes('|'))
    html += `<tr>${cells(lines[i++]).slice(0, head.length).map((c, k) => cell('td', c, k)).join('')}</tr>`
  return [`<div class="table">${html}</tbody></table></div>`, i]
}

export function render(src: string, offset: number | null = 0): string {
  const lines = src.replace(/\r\n?/g, '\n').split('\n')
  const out: string[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) {
      i++
      continue
    }
    let m = line.match(FENCE)
    if (m) {
      const body: string[] = []
      i++
      while (i < lines.length && !lines[i].trim().startsWith(m[1])) body.push(lines[i++])
      i++
      out.push(`<pre><code>${esc(body.join('\n'))}</code></pre>`)
      continue
    }
    if ((m = line.match(HEADING))) {
      out.push(`<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`)
      i++
      continue
    }
    if (RULE.test(line)) {
      out.push('<hr>')
      i++
      continue
    }
    if (QUOTE.test(line)) {
      const body: string[] = []
      while (i < lines.length && QUOTE.test(lines[i])) body.push(lines[i++].replace(/^ {0,3}> ?/, ''))
      out.push(`<blockquote>${render(body.join('\n'), null)}</blockquote>`)
      continue
    }
    if (isTable(lines, i)) {
      const [html, next] = table(lines, i)
      out.push(html)
      i = next
      continue
    }
    if (LIST.test(line)) {
      const [html, next] = list(lines, i, offset)
      out.push(html)
      i = next
      continue
    }
    const para = [line]
    i++
    while (i < lines.length && lines[i].trim() && !starts(lines, i)) para.push(lines[i++])
    out.push(`<p>${inline(para.join('\n'))}</p>`)
  }
  return out.join('')
}
