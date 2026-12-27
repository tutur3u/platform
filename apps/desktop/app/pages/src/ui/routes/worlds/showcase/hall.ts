/**
 * The hall of EduFest, in metres, as visitors of Tuturuuu Worlds see it. The
 * places are those of `packages/worlds/src/edufest-hall.ts`, which never change
 * while the printed codes are in use: the test compares every one of them.
 */
export interface Box {
  id: string;
  number: number;
  /** Its middle. */
  x: number;
  z: number;
  width: number;
  depth: number;
  heading: 0 | 90 | 180;
}

export const HALL = {
  width: 42,
  depth: 32.65,
  entrance: { x: 21, z: 31.35 },
  stage: { x: 38, z: 16.2, width: 4, depth: 15 },
} as const;

const SIZE = { width: 2.8, depth: 1.8 } as const;
const COLUMNS = [4.1, 7.3, 10.5, 13.7, 16.9];
/** Two rows stand back to back, so one of them faces the other way. */
const ROWS = [3.8, 5.8, 9.6, 11.6, 15.4, 17.4, 21.2, 23.2, 27, 29];
const AT_THE_SIDE = [4.8, 10.6, 16.4, 22.2, 28];

const placed = [
  ...ROWS.flatMap((z, row) =>
    COLUMNS.map((x) => ({ x, z, heading: row % 2 ? 0 : 180 }) as const)
  ),
  ...AT_THE_SIDE.map((z) => ({ x: 19.35, z, heading: 90 }) as const),
];
export const BOXES: readonly Box[] = placed.map((place, index) => ({
  id: `b${String(index + 1).padStart(2, '0')}`,
  number: index + 1,
  ...SIZE,
  ...place,
}));

/** The ground it covers. Turned to the side, width and depth change places. */
export function groundOf({ width, depth, heading }: Box) {
  return heading === 90 ? { width: depth, depth: width } : { width, depth };
}

/** Its place on the plan, in parts of the hall. */
export function placeOf(
  { x, z }: { x: number; z: number },
  { width, depth }: { width: number; depth: number }
) {
  const part = (value: number, of: number) => `${(100 * value) / of}%`;
  return {
    left: part(x - width / 2, HALL.width),
    top: part(z - depth / 2, HALL.depth),
    width: part(width, HALL.width),
    height: part(depth, HALL.depth),
  };
}
