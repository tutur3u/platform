/** How each collection looks on the graph: a colour and a shape, so neither has to be told apart alone. */
export const SHAPES = ['circle', 'square', 'diamond', 'triangle', 'hexagon', 'wedge', 'cross'] as const;
export type Shape = (typeof SHAPES)[number];
export const TONES = 8;

/** Collections that have records come first, so empty ones do not use up colours. */
export function toneOrder(collections: { id: string; count: number }[]) {
  return [...collections.filter((item) => item.count > 0), ...collections.filter((item) => item.count === 0)].map((item) => item.id);
}

/** Colours repeat after 8 collections and shapes after 7, so 56 collections stay distinct. */
export function collectionMark(order: string[], id: string): { tone: number; color: string; shape: Shape } {
  const index = Math.max(0, order.indexOf(id));
  const tone = index % TONES + 1;
  return { tone, color: `var(--graph-${tone})`, shape: SHAPES[index % SHAPES.length]! };
}

type Point = [number, number];
const ring = (sides: number, turn: number, size: number): Point[] => Array.from({ length: sides }, (_, index) => {
  const angle = turn + index / sides * Math.PI * 2;
  return [Math.cos(angle) * size, Math.sin(angle) * size];
});
/** Corners at radius 1, sized so every shape covers about as much as the circle. */
const CORNERS: Partial<Record<Shape, Point[]>> = {
  square: ring(4, Math.PI / 4, 1.24),
  diamond: ring(4, 0, 1.3),
  triangle: ring(3, -Math.PI / 2, 1.45),
  hexagon: ring(6, 0, 1.12),
  wedge: ring(3, Math.PI / 2, 1.45),
  cross: [[-0.45, -1.2], [0.45, -1.2], [0.45, -0.45], [1.2, -0.45], [1.2, 0.45], [0.45, 0.45], [0.45, 1.2], [-0.45, 1.2], [-0.45, 0.45], [-1.2, 0.45], [-1.2, -0.45], [-0.45, -0.45]],
};

export function traceShape(path: Pick<Path2D, 'moveTo' | 'lineTo' | 'arc' | 'closePath'>, shape: Shape, x: number, y: number, r: number) {
  const corners = CORNERS[shape];
  if (!corners) {
    path.moveTo(x + r, y);
    path.arc(x, y, r, 0, Math.PI * 2);
    return;
  }
  corners.forEach(([dx, dy], index) => index ? path.lineTo(x + dx * r, y + dy * r) : path.moveTo(x + dx * r, y + dy * r));
  path.closePath();
}

/** The same outline as SVG points; undefined for a circle. */
export const shapePoints = (shape: Shape, center: number, r: number) =>
  CORNERS[shape]?.map(([dx, dy]) => `${(center + dx * r).toFixed(2)},${(center + dy * r).toFixed(2)}`).join(' ');

/** Dash patterns for links, one per label from the most used on. The last one is for every other label. */
export const LINK_LOOKS: readonly (readonly number[])[] = [[], [11, 5], [4, 4], [11, 4, 2, 4], [14, 4, 2, 4, 2, 4], [6, 2]];
/** Round dots, which no saved link has. */
export const SUGGESTED_DASH = [0.1, 5];
/** Colours from the end of the list, since types take them from the start. The most used label stays plain. */
export const linkTone = (look: number) => look === 0 || look >= LINK_LOOKS.length - 1 ? undefined : TONES + 1 - look;

/** Which look each label gets, by how often it is used. */
export function linkLooks(labels: Iterable<string>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const label of labels) counts.set(label, (counts.get(label) ?? 0) + 1);
  return new Map([...counts].sort(([a, x], [b, y]) => y - x || (a < b ? -1 : 1)).map(([label], index) => [label, Math.min(index, LINK_LOOKS.length - 1)]));
}
