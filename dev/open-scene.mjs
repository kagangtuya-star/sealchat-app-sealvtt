import { initialScene } from '../src/model.ts'

// Geometry tests supply their own walls and light sources. Keep all eyes west of x=680.
export function openScene(board) {
  const scene = initialScene(board)
  for (const p of scene.pieces) if (p.shareVision) p.sight = 6
  scene.pieces.find(p => p.id === 'p2').x = 672
  return { ...scene, marks: [], fogEnabled: false, dark: false }
}
