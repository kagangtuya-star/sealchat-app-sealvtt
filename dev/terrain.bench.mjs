// Run with node dev/terrain.bench.mjs. Geometry timings only, not canvas FPS.
import { initialCatalog, initialScene } from '../src/model.ts'
import { encodeHeights, terrainGrid } from '../src/terrain.ts'
import { terrainMesh, terrainPoint, wallProjector, wallRuns } from '../src/terrainMesh.ts'
import { poses, projection } from '../src/projection.ts'

const board = { ...initialCatalog().maps.find(m => m.id === 'Dungeon'), width: 12800, height: 12800 }
const scene = initialScene(board)
const cells = Uint8Array.from({ length: 40000 }, (_, i) => {
  const x = i % 200, y = Math.floor(i / 200)
  return x % 5 && y % 5 ? 1 + (Math.floor(x / 5) + Math.floor(y / 5)) % 7 : 0
})
const terrain = scene.terrain = { ...terrainGrid(board, board.grid), data: encodeHeights(cells) }
const point = i => ({ x: 32 + (i * 73 % 198) * 64, y: 32 + (i * 53 % 197) * 64 })
const walls = Array.from({ length: 1000 }, (_, i) => {
  const { x, y } = point(i)
  return [x, y, x + 128, y + 192]
})
scene.pieces = Array.from({ length: 100 }, (_, i) => ({ ...scene.pieces[0], ...point(i), id: String(i) }))
const over = { live: { moving: [] }, drag: {}, committing: {} }
const cam = { x: 640, y: -2200, z: .5, yaw: 45, pitch: 35 }
const view = projection(cam)
const mesh = terrainMesh(terrain, board)
console.log({ cells: cells.length, tops: mesh.tops.length, sides: mesh.sides.length })

function bench(name, count, run) {
  for (let i = 0; i < 5; i++) run(i)
  const times = []
  for (let i = 0; i < count; i++) {
    const start = performance.now()
    run(i)
    times.push(performance.now() - start)
  }
  times.sort((a, b) => a - b)
  const ms = p => times[Math.floor(p * count)].toFixed(4)
  console.log(`${name} median ${ms(.5)} ms, p95 ${ms(.95)} ms`)
}
bench('One pick', 1000, i => terrainPoint(terrain, board, view, view.project(point(i))))
bench('100 poses', 100, () => poses({ scene, board, gm: true }, over, scene.grid, cam, view))
bench('1000 walls', 50, () => walls.map(segment => wallRuns(terrain, segment)))
const project = wallProjector(), source = walls.map(segment => ({ segment }))
bench('1000 walls (unchanged)', 100, () => project(source, terrain, board))
