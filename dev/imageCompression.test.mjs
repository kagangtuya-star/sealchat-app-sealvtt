import test from 'node:test'
import assert from 'node:assert/strict'
import { createThumbnail, prepareImage } from '../src/imageCompression.ts'

function image(type, header, size = 102400) {
  return new File([Uint8Array.from(header), new Uint8Array(size - header.length)], 'a.b.jpg', { type })
}
const jpeg = image('image/jpeg', [255, 216, 255])

function browser(t, width = 4096, height = 1024) {
  let closed = 0
  const bitmap = { width, height, close() { closed++ } }
  const canvas = {
    getContext: () => ({ drawImage(_, x, y, w, h) { canvas.drawn = [x, y, w, h] } }),
    toBlob(done, type, quality) {
      canvas.quality = quality
      done(new Blob(['encoded'], { type }))
    },
  }
  globalThis.createImageBitmap = async () => bitmap
  globalThis.document = { createElement: () => canvas }
  t.after(() => {
    delete globalThis.createImageBitmap
    delete globalThis.document
    assert.ok(closed > 0)
    assert.ok(!canvas.width && !canvas.height)
  })
  return canvas
}

test('maps retain dimensions; assets resize proportionally', async t => {
  const canvas = browser(t)
  for (const map of [true, false]) {
    const result = await prepareImage(jpeg, map, true, () => {})
    assert.deepEqual([result.width, result.height], map ? [4096, 1024] : [2048, 512])
    assert.equal(result.file.name, 'a.b.webp')
    assert.equal(result.file.type, 'image/webp')
    assert.equal(canvas.quality, map ? 0.9 : 0.85)
  }
})

test('skip animated formats, small files and disabled compression', async t => {
  browser(t)
  const apng = image('image/png', [137,80,78,71,13,10,26,10,0,0,0,8,97,99,84,76, ...new Array(12).fill(0),0,0,0,0,73,68,65,84])
  let attempts = 0
  for (const file of [apng, image('image/gif', []), image('image/webp', []), image('image/jpeg', [255,216], 100), jpeg]) {
    const result = await prepareImage(file, false, file !== jpeg, () => attempts++)
    assert.equal(result.file, file)
  }
  assert.equal(attempts, 0)
})

test('unsupported, larger or failed encodes restore original file and dimensions', async t => {
  const canvas = browser(t)
  for (const blob of [null, new Blob(['x'], { type: 'image/png' }), new Blob([jpeg], { type: 'image/webp' }), new Error()]) {
    canvas.toBlob = done => {
      if (blob instanceof Error) throw blob
      done(blob)
    }
    const result = await prepareImage(jpeg, false, true, () => {})
    assert.equal(result.file, jpeg)
    assert.equal(result.width, 4096)
  }
})

test('large images skip encoding without bypassing map validation', async t => {
  browser(t, 18000, 3000)
  assert.equal((await prepareImage(jpeg, false, true, () => {})).file, jpeg)
  await assert.rejects(prepareImage(jpeg, true, true, () => {}), /地图边长/)
})

test('createThumbnail scales longest edge to 320px WebP and handles failures gracefully', async t => {
  const canvas = browser(t, 3200, 1600)
  const thumb = await createThumbnail(jpeg)
  assert.ok(thumb)
  assert.equal(thumb.name, 'a.b.thumb.webp')
  assert.equal(thumb.type, 'image/webp')
  assert.deepEqual(canvas.drawn, [0, 0, 320, 160])
  assert.deepEqual([canvas.width, canvas.height], [0, 0])
  assert.equal(canvas.quality, 0.78)

  canvas.toBlob = done => done(new Blob([jpeg, jpeg], { type: 'image/webp' }))
  assert.equal(await createThumbnail(jpeg), undefined)
})
