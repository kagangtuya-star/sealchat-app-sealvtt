import { walls, type Mark, type Scene } from './model.ts'

// Positional encoding keeps static geometry compact without changing mark order or IDs.
type Segment = [
  string,
  number,
  number,
  number,
  number,
  number,
  number,
  boolean,
  string,
  number,
  number | undefined,
  string,
  boolean,
  boolean | undefined,
  Mark['beam'],
]
export type PackedScene = Omit<Scene, 'marks'> & { marks: (Mark | Segment)[] }
export const geometry = (m: Mark) => walls.includes(m.kind) || m.kind === 'light'
export const maxGeometry = 1600
export const wallCapacity = (marks: Mark[], replace = false) =>
  Math.min(350, maxGeometry - marks.filter((m) => geometry(m) && (!replace || m.kind === 'light')).length)
export function packScene(scene: Scene): PackedScene {
  return {
    ...scene,
    marks: scene.marks.map((m): Mark | Segment => {
      if (!geometry(m) || m.points.length !== 2 || m.rotation || m.text || m.template) return m
      const [a, b] = m.points
      return [
        m.id,
        m.version,
        walls.indexOf(m.kind),
        a.x,
        a.y,
        b.x,
        b.y,
        m.open,
        m.color,
        m.width,
        m.opacity,
        m.dash,
        m.fill,
        m.blend,
        m.beam,
      ]
    }),
  }
}
export function unpackScene(scene: PackedScene): Scene {
  return {
    ...scene,
    marks: scene.marks.map((m) => {
      if (!Array.isArray(m)) return m
      const [id, version, k, x, y, u, v, open, color, width, opacity, dash, fill, blend, beam] = m
      return {
        id,
        version,
        kind: walls[k] || 'light',
        points: [
          { x, y },
          { x: u, y: v },
        ],
        open,
        color,
        width,
        opacity: opacity ?? undefined,
        dash,
        fill,
        blend: blend ?? undefined,
        beam: beam ?? undefined,
        text: '',
      }
    }),
  }
}
