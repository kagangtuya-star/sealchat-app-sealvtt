import { getCellCorners, getCellLocation, getCellPixelSize, getNearestCellCoordinates } from './legacy/helpers/grid'
import { distance, type Grid, type Point } from './model'

export function geometry(grid: Grid) {
  const type = grid.type === 'none' ? 'square' : grid.type
  const g = {
    type,
    size: { x: 1, y: 1 },
    measurement: {
      type: type !== 'square' && grid.metric !== 'euclidean' ? ('manhattan' as const) : grid.metric,
      scale: grid.unit,
    },
    inset: { topLeft: { x: 0, y: 0 }, bottomRight: { x: 1, y: 1 } },
  }
  return { g, cell: getCellPixelSize(g, grid.size, grid.size) }
}

export function snapCorner(p: Point, grid: Grid): Point {
  if (!grid.snap || grid.type === 'none') return p
  const { g, cell } = geometry(grid)
  const coord = getNearestCellCoordinates(g, p.x - grid.x, p.y - grid.y, cell)
  const center = getCellLocation(g, coord.x, coord.y, cell)
  const corners = getCellCorners(g, center.x + grid.x, center.y + grid.y, cell)
  return corners.reduce((best, q) => distance(p, q) < distance(p, best) ? q : best)
}
