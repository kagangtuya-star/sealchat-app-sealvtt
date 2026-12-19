import { backdropMaterials, builtinOf, type Asset, type Board } from './model'
const files = import.meta.glob('./legacy/*/*.{jpg,png}', { eager: true, import: 'default' }) as Record<
  string,
  string
>
const bundled = new Set(Object.values(files))
export const backdropUrl = (key: string) => Object.keys(backdropMaterials).includes(key)
  ? files[`./legacy/maps/${key}.jpg`] : key
export function url(a?: Asset) {
  if (!a) return ''
  const id = builtinOf(a)
  return (
    a.url ||
    files[`./legacy/tokens/${id === 'Blood Hunter' ? 'BloodHunter' : id}.png`] ||
    files[`./legacy/maps/${id}.png`] ||
    files[`./legacy/maps/${id}.jpg`]
  )
}
// Drag data type for library entries: a JSON array of ids.
export const libraryDrag = 'application/x-vtt-assets'
export function thumb(a?: Asset) {
  if (!a) return ''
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
