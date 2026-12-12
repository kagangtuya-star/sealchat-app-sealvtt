import Vector2 from "./Vector2";
import type { SpellTemplate } from "../types/SpellTemplate";
type MapSize = { x: number; y: number };
const CIRCLE_SEGMENTS = 32;
function approximateCircle(
  center: Vector2,
  radius: number,
  segments: number
): Vector2[] {
  let points: Vector2[] = [];
  for (let i = 0; i < segments; i++) {
    const angle = (Math.PI * 2 * i) / segments;
    points.push({
      x: center.x + Math.cos(angle) * radius,
      y: center.y + Math.sin(angle) * radius,
    });
  }
  return points;
}

function getMinSide(mapSize: MapSize) {
  return mapSize.x < mapSize.y ? mapSize.x : mapSize.y;
}

export function getTemplatePointsInPixels(
  template: SpellTemplate,
  mapSize: MapSize
): Vector2[] {
  const origin = Vector2.multiply(template.origin, mapSize);
  const minSide = getMinSide(mapSize);

  if (template.type === "circle" || template.type === "ring") {
    const radius = (template.params.radius || 0) * minSide;
    return approximateCircle(origin, radius, CIRCLE_SEGMENTS);
  }
  if (template.type === "rectangle") {
    const width = (template.params.width || 0) * mapSize.x;
    const height = (template.params.height || 0) * mapSize.y;
    const half = { x: width / 2, y: height / 2 };
    const corners = [
      { x: origin.x - half.x, y: origin.y - half.y },
      { x: origin.x + half.x, y: origin.y - half.y },
      { x: origin.x + half.x, y: origin.y + half.y },
      { x: origin.x - half.x, y: origin.y + half.y },
    ];
    return corners.map((corner) =>
      Vector2.rotate(corner, origin, template.rotation)
    );
  }
  if (template.type === "cone") {
    const length = (template.params.length || 0) * minSide;
    const angle = template.params.angle || 0;
    const direction = {
      x: Math.cos((template.rotation * Math.PI) / 180),
      y: Math.sin((template.rotation * Math.PI) / 180),
    };
    const left = Vector2.rotateDirection(direction, angle / 2);
    const right = Vector2.rotateDirection(direction, -angle / 2);
    return [
      origin,
      Vector2.add(origin, Vector2.multiply(left, length)),
      Vector2.add(origin, Vector2.multiply(right, length)),
    ];
  }
  if (template.type === "line") {
    const points = template.params.points || [];
    return points.map((point) => Vector2.multiply(point, mapSize));
  }
  if (template.type === "path") {
    const points = template.params.points || [];
    return points.map((point) => Vector2.multiply(point, mapSize));
  }
  return [];
}
