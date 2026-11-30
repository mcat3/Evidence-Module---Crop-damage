import type { MultiPolygon, Polygon, Position } from "geojson";

export type EditableArea = Polygon | MultiPolygon;

/** Every outline and hole. Each is closed, so its last corner repeats its first. */
export const ringsOf = (area: EditableArea): Position[][] =>
  (area.type === "Polygon" ? area.coordinates : area.coordinates.flat());

/** Copies the area and changes one ring. `change` gets the ring's corners without the repeated last one. */
function changeRing(area: EditableArea, ring: number, change: (corners: Position[]) => void): EditableArea {
  const next = structuredClone(area);
  const corners = ringsOf(next)[ring];
  corners.pop();
  change(corners);
  corners.push([...corners[0]]);
  return next;
}

export const moveCorner = (area: EditableArea, ring: number, corner: number, to: Position) =>
  changeRing(area, ring, (corners) => { corners[corner] = to; });

export const insertCorner = (area: EditableArea, ring: number, corner: number, at: Position) =>
  changeRing(area, ring, (corners) => { corners.splice(corner, 0, at); });

/** Null if only three corners are left. */
export const removeCorner = (area: EditableArea, ring: number, corner: number) =>
  (ringsOf(area)[ring].length <= 4 ? null : changeRing(area, ring, (corners) => { corners.splice(corner, 1); }));

const side = ([ax, ay]: Position, [bx, by]: Position, [cx, cy]: Position) =>
  Math.sign((bx - ax) * (cy - ay) - (by - ay) * (cx - ax));

/** True if an edge next to this corner crosses another edge of the same ring. */
export function crossesItself(area: EditableArea, ring: number, corner: number): boolean {
  const closed = ringsOf(area)[ring];
  const count = closed.length - 1;
  return [(corner - 1 + count) % count, corner % count].some((edge) => {
    const [a, b] = [closed[edge], closed[edge + 1]];
    for (let other = 0; other < count; other++) {
      if (other === edge || (other + 1) % count === edge || (edge + 1) % count === other) continue;
      const [c, d] = [closed[other], closed[other + 1]];
      if (side(a, b, c) !== side(a, b, d) && side(c, d, a) !== side(c, d, b)) return true;
    }
    return false;
  });
}
