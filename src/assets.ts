import { shallowRef } from 'vue'
import { builtinOf, type Asset, type Board } from './model'
const files = import.meta.glob('./legacy/*/*.{jpg,png}', { eager: true, import: 'default' }) as Record<
  string,
  string
>
const bundled = new Set(Object.values(files))
export function url(a?: Asset) {
  if (!a) return ''
  const id = builtinOf(a)
  return (
    a.url ||
    files[`./legacy/tokens/${id === 'Blood Hunter' ? 'BloodHunter' : id}.png`] ||
    files[`./legacy/maps/${id === 'Ruin' ? 'Stone' : id}.jpg`]
  )
}
// Drag data type for library entries: a JSON array of ids.
export const libraryDrag = 'application/x-vtt-assets'
// The tidal ruin is painted at runtime, so its thumbnail is a downscaled copy of that painting.
const ruinPreview = shallowRef('')
function paintPreview() {
  if (ruinPreview.value) return
  const board = ruin(paintPreview)
  if (!board) return
  const c = document.createElement('canvas')
  c.width = 320
  c.height = 205
  c.getContext('2d')!.drawImage(board, 0, 0, c.width, c.height)
  try {
    ruinPreview.value = c.toDataURL('image/webp', 0.82)
  } catch {
    // A sandbox that disallows canvas readback must not break the entire library.
    ruinPreview.value = files['./legacy/maps/Stone.jpg']
  }
}
export function thumb(a?: Asset) {
  if (!a) return ''
  if (builtinOf(a) === 'Ruin') {
    if (!ruinPreview.value) paintPreview()
    return ruinPreview.value || url(a)
  }
  if (!('grid' in a)) return url(a)
  const thumbUrl = (a as Board).thumbUrl
  if (thumbUrl) return thumbUrl
  const raw = url(a)
  const m = raw.match(/^(https?:\/\/[^/?#@\s]+\/(?:[^?#\s]+\/)?api\/v1\/attachment\/[A-Za-z0-9_-]+)(?:\?.*)?$/)
  return m ? `${m[1]}/thumb?size=320` : raw
}
const cache = new Map<string, HTMLImageElement>()
// Every caller waiting on a load is told, so the board and a thumbnail can share one image.
const waiting = new Map<string, Set<() => void>>()
export function image(src: string, invalidate: () => void) {
  if (!src) return
  if (!cache.has(src)) {
    const img = new Image()
    // Package textures are cross-origin inside the opaque app iframe, even on the same host.
    if (bundled.has(src) || (import.meta.env.DEV && src.startsWith('/'))) img.crossOrigin = 'anonymous'
    const done = () => {
      if (cache.get(src) !== img) return
      const listeners = waiting.get(src)
      waiting.delete(src)
      listeners?.forEach((f) => f())
    }
    img.onload = done
    let retried = false
    img.onerror = () => {
      if (cache.get(src) !== img) return
      if (!retried) {
        retried = true
        setTimeout(() => {
          if (cache.get(src) === img) img.src = src
        }, 500)
        return
      }
      // Allow a later redraw to reload the image without requesting it every frame.
      setTimeout(() => {
        if (cache.get(src) === img) cache.delete(src)
      }, 30000)
      done()
    }
    waiting.set(src, new Set())
    img.src = src
    if (cache.size > 200) {
      const oldest = cache.keys().next().value!
      cache.delete(oldest)
      waiting.delete(oldest)
    }
    cache.set(src, img)
  }
  waiting.get(src)?.add(invalidate)
  const img = cache.get(src)!
  return img.naturalWidth ? img : undefined
}

// Build the starter board once from the legacy terrain textures.
let ruins: HTMLCanvasElement
export function ruin(invalidate: () => void) {
  if (ruins) return ruins
  const textures = ['Stone', 'Water', 'Grass', 'Wood'].map((id) =>
    image(files[`./legacy/maps/${id}.jpg`], invalidate),
  )
  if (textures.some((t) => !t)) return
  const c = document.createElement('canvas')
  c.width = 1600
  c.height = 1024
  const g = c.getContext('2d')!
  let seed = 442
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  function circle(x: number, y: number, r: number, fill: string, stroke = '', w = 1) {
    g.beginPath()
    g.arc(x, y, r, 0, Math.PI * 2)
    if (fill) {
      g.fillStyle = fill
      g.fill()
    }
    if (stroke) {
      g.strokeStyle = stroke
      g.lineWidth = w
      g.stroke()
    }
  }
  function rect(x: number, y: number, w: number, h: number, color: string) {
    g.fillStyle = color
    g.fillRect(x, y, w, h)
  }
  function surface(i: number, tint: string) {
    g.fillStyle = g.createPattern(textures[i]!, 'repeat')!
    g.fillRect(0, 0, 1600, 1024)
    rect(0, 0, 1600, 1024, tint)
  }
  const shadow = (blur = 18) => {
    g.shadowColor = '#071a1de0'
    g.shadowBlur = blur
    g.shadowOffsetY = blur * 0.5
  }
  surface(1, '#073e42a8')
  for (let i = 0; i < 2100; i++) rect(rnd() * 1600, rnd() * 1024, rnd() * 25 + 3, rnd() * 2, '#87e9d422')
  const island = new Path2D(
    'M 416 64 H 645 V 0 H 960 V 64 H 1184 V 192 H 1312 V 832 H 1184 V 960 H 960 V 1024 H 640 V 960 H 416 V 832 H 288 V 192 H 416 Z',
  )
  g.save()
  shadow(35)
  g.lineWidth = 42
  g.strokeStyle = '#243330'
  g.stroke(island)
  g.restore()
  g.lineWidth = 24
  g.strokeStyle = '#9a9981'
  g.stroke(island)
  g.save()
  g.clip(island)
  surface(0, '#45494163')
  for (let i = 0; i < 25; i++)
    for (let j = 0; j < 16; j++) {
      const x = i * 64,
        y = j * 64
      rect(x, y, 64, 64, `rgba(22,31,27,${rnd() * 0.28})`)
      rect(x, y, 64, 2, '#18222099')
      rect(x, y, 2, 64, '#22292299')
      rect(x + 2, y + 2, 61, 1, '#f1dbac55')
      if (rnd() < 0.2) {
        g.beginPath()
        g.moveTo(x, y)
        g.lineTo(x + 24, y + rnd() * 30)
        g.lineTo(x + 20, y + 30)
        g.lineTo(x + rnd() * 64, y + 64)
        g.strokeStyle = '#242c2866'
        g.lineWidth = 1.5
        g.stroke()
      }
    }
  g.restore()
  for (const x of [0, 1304]) {
    g.save()
    shadow()
    rect(x, 409, 296, 206, '#2f3028')
    g.restore()
    for (let j = 0; j < 12; j++) {
      g.save()
      g.beginPath()
      g.rect(x + j * 25, 416 + rnd() * 7, 23, 188 - rnd() * 8)
      g.clip()
      surface(3, '#4c382c77')
      g.restore()
      for (const y of [438, 586]) circle(x + j * 25 + 12, y, 3, '#34291c')
    }
  }
  g.save()
  g.translate(800, 512)
  for (const r of [290, 281, 245, 235, 202, 78, 58]) circle(0, 0, r, '#36484118', '#262b25b8', 6)
  for (const r of [285, 240, 205, 75, 54]) circle(0, 0, r, '', '#c2ac7bad', 2)
  for (let n = 0; n < 48; n++) {
    g.rotate(Math.PI / 24)
    rect(-1, 244, 2, 36, '#353a2fc4')
    if (n % 2) continue
    g.beginPath()
    g.moveTo(-7, 263)
    g.lineTo(0, 253)
    g.lineTo(7, 263)
    g.lineTo(0, 273)
    g.closePath()
    g.strokeStyle = '#d8c398bd'
    g.stroke()
    if (n % 6) continue
    g.beginPath()
    g.moveTo(-23, 74)
    g.lineTo(0, n % 12 ? 141 : 197)
    g.lineTo(23, 74)
    g.closePath()
    g.fillStyle = '#383b33aa'
    g.fill()
    g.stroke()
  }
  g.restore()
  for (const x of [372, 515, 1085, 1228])
    for (const y of [256, 768]) {
      g.save()
      shadow(22)
      rect(x - 39, y - 39, 78, 78, '#353933')
      g.restore()
      rect(x - 36, y - 36, 72, 72, '#848370')
      for (const [r, col] of [
        [36, '#484e43'],
        [30, '#acaa93'],
        [24, '#666757'],
        [20, '#92917b'],
      ] as const)
        circle(x, y, r, col, '#45483e', 2)
    }
  for (let n = 0; n < 95; n++) {
    const x = rnd() * 1600,
      y = rnd() * 1024
    if ((y > 360 && y < 664) || (x > 450 && x < 1150 && y > 135 && y < 889)) continue
    if (!g.isPointInPath(island, x, y) && x > 180 && x < 1420) continue
    const r = 18 + rnd() * 52
    g.save()
    shadow()
    circle(x, y, r, '#20352c')
    g.restore()
    for (let j = 0; j < 95; j++) {
      const a = rnd() * Math.PI * 2,
        d = Math.sqrt(rnd()) * r
      circle(
        x + Math.cos(a) * d,
        y + Math.sin(a) * d,
        2 + rnd() * 10,
        `hsla(${83 + rnd() * 60},${20 + rnd() * 22}%,${14 + rnd() * 22}%,.8)`,
      )
    }
  }
  for (const x of [515, 1085])
    for (const y of [256, 768]) {
      const light = g.createRadialGradient(x, y, 3, x, y, 135)
      light.addColorStop(0, '#ffc158c0')
      light.addColorStop(1, '#e3992500')
      g.fillStyle = light
      g.fillRect(x - 135, y - 135, 270, 270)
      circle(x, y, 11, '#ffda78', '#844c1a', 4)
      circle(x, y, 6, '#fff9ce')
    }
  ruins = c
  return c
}
