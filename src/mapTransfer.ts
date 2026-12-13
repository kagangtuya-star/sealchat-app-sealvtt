import { ruin, url } from './assets'
import { builtinOf, type Board } from './model'
import { ddDocument, maxWallFile, readWallJSON } from './wallData'

export async function readMapFile(file: File) {
  if (file.size > maxWallFile) throw Error('DD2VTT 文件超过 64 MiB')
  const data = readWallJSON(await file.text())
  if (typeof data.image !== 'string' || !data.image.trim()) throw Error('DD2VTT 缺少内嵌底图')
  let raw: string
  try { raw = atob(data.image.replace(/^data:image\/[\w+.-]+;base64,/i, '')) }
  catch { throw Error('DD2VTT 底图编码无效') }
  delete data.image
  const ext = raw.startsWith('\x89PNG\r\n\x1a\n') ? 'png' : raw.startsWith('\xff\xd8\xff') ? 'jpeg'
    : raw.startsWith('RIFF') && raw.slice(8, 12) === 'WEBP' ? 'webp' : raw.startsWith('GIF8') ? 'gif' : ''
  if (!ext) throw Error('DD2VTT 底图不是支持的图片格式')
  const bytes = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
  const image = new File([bytes], file.name.replace(/\.[^.]+$/, `.${ext}`), { type: `image/${ext}` })
  return { data, image }
}

function ruinImage() {
  return new Promise<HTMLCanvasElement>((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('遗迹底图加载超时')), 15000)
    function ready() {
      const canvas = ruin(ready)
      if (canvas) {
        clearTimeout(timer)
        resolve(canvas)
      }
    }
    ready()
  })
}

async function background(board: Board): Promise<Blob> {
  if (builtinOf(board) !== 'Ruin') {
    const response = await fetch(url(board))
    if (!response.ok) throw Error('无法读取地图底图')
    const blob = await response.blob()
    const bitmap = await createImageBitmap(blob)
    if (board.url && bitmap.width === board.width && bitmap.height === board.height) {
      bitmap.close()
      return blob
    }
    // Match the dimensions used for rendering, including stretched terrain textures.
    const canvas = document.createElement('canvas')
    canvas.width = board.width
    canvas.height = board.height
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, board.width, board.height)
    bitmap.close()
    return png(canvas)
  }
  return png(await ruinImage())
}

function png(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(blob => blob ? resolve(blob) : reject(Error('底图编码失败')), 'image/png'))
}

export async function downloadMap(board: Board, walls: Parameters<typeof ddDocument>[1]) {
  const blob = await background(board)
  if (!blob.size || blob.size * 4 / 3 > maxWallFile) throw Error('底图为空或超过 DD2VTT 文件大小限制')
  const image = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1])
    reader.onerror = () => reject(Error('读取底图失败'))
    reader.readAsDataURL(blob)
  })
  const file = new Blob([JSON.stringify(ddDocument(board, walls, image))], { type: 'application/json' })
  if (file.size > maxWallFile) throw Error('DD2VTT 文件超过 64 MiB')
  const link = document.createElement('a')
  link.download = `${board.name.replace(/[\\/:*?"<>|]/g, '_')}.dd2vtt`
  link.href = URL.createObjectURL(file)
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 30000)
}
