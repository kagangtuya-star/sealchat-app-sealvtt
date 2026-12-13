async function staticImage(file: File) {
  if (file.size < 100 * 1024 || !['image/png', 'image/jpeg'].includes(file.type)) return false
  const data = new DataView(await file.slice(0, 65536).arrayBuffer())
  if (file.type === 'image/jpeg') return data.getUint16(0) === 0xffd8
  if (data.getUint32(0) !== 0x89504e47 || data.getUint32(4) !== 0x0d0a1a0a) return false
  // APNG places acTL before IDAT. Keep the original if the bounded scan is inconclusive.
  for (let i = 8; i + 8 <= data.byteLength; i += data.getUint32(i) + 12) {
    const type = data.getUint32(i + 4)
    if (type === 0x6163544c) return false // acTL
    if (type === 0x49444154) return true // IDAT
  }
  return false
}

export async function prepareImage(file: File, map: boolean, compress: boolean, onEncode: () => void) {
  const bitmap = await createImageBitmap(file)
  const original = { file, width: bitmap.width, height: bitmap.height }
  const longest = Math.max(bitmap.width, bitmap.height)
  let canvas: HTMLCanvasElement | undefined
  try {
    if (map && (Math.min(bitmap.width, bitmap.height) < 64 || longest > 16384))
      throw Error('地图边长需在 64 到 16384 像素之间')
    if (!compress || bitmap.width * bitmap.height > 32 * 1024 * 1024) return original
    try {
      if (!(await staticImage(file))) return original
      onEncode()
      const scale = map ? 1 : Math.min(1, 2048 / longest)
      canvas = document.createElement('canvas')
      const width = canvas.width = Math.max(1, Math.round(bitmap.width * scale))
      const height = canvas.height = Math.max(1, Math.round(bitmap.height * scale))
      const ctx = canvas.getContext('2d')
      if (!ctx) return original
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(bitmap, 0, 0, width, height)
      const blob = await new Promise<Blob | null>(resolve => canvas!.toBlob(resolve, 'image/webp', map ? 0.9 : 0.85))
      if (blob?.type !== 'image/webp' || !blob.size || blob.size >= file.size) return original
      const name = file.name.replace(/\.[^.]+$/, '') + '.webp'
      return { file: new File([blob], name, { type: blob.type }), width, height }
    } catch {
      return original
    }
  } finally {
    bitmap.close()
    if (canvas) canvas.width = canvas.height = 0
  }
}

export async function createThumbnail(file: File, maxSize = 320): Promise<File | undefined> {
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return undefined
  let bitmap: ImageBitmap | undefined
  let canvas: HTMLCanvasElement | undefined
  try {
    bitmap = await createImageBitmap(file)
    const longest = Math.max(bitmap.width, bitmap.height)
    if (longest < 1 || (longest <= maxSize && file.size < 30 * 1024 && file.type === 'image/webp')) return undefined
    const scale = Math.min(1, maxSize / longest)
    canvas = document.createElement('canvas')
    const width = canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    const height = canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) return undefined
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bitmap, 0, 0, width, height)
    const blob = await new Promise<Blob | null>(resolve => canvas!.toBlob(resolve, 'image/webp', 0.78))
    if (blob?.type !== 'image/webp' || !blob.size || blob.size >= file.size) return undefined
    const name = file.name.replace(/\.[^.]+$/, '') + '.thumb.webp'
    return new File([blob], name, { type: blob.type })
  } catch {
    return undefined
  } finally {
    bitmap?.close()
    if (canvas) canvas.width = canvas.height = 0
  }
}
