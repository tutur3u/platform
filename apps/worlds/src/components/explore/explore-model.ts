import {
  containsPoint,
  objectBounds,
  objectsAt,
  type Point,
  type WorldObject,
} from '@tuturuuu/worlds';
import { edufestHall } from '@tuturuuu/worlds/edufest-hall';
import type { WorldsTranslator } from '../../i18n/messages.ts';
import { normalizeSearch } from '../../i18n/search.ts';

export const HALL = edufestHall;
/** One movement step in metres, the distance `connection.move` sends. */
export const EXPLORE_MOVE_STEP = 0.5;

export type HallBooth = {
  id: string;
  number: number;
  object: WorldObject;
  bounds: ReturnType<typeof objectBounds>;
};

export function boothNumber(object: WorldObject): number {
  return Number(object.id.replace(/\D/g, ''));
}

export const HALL_BOOTHS: readonly HallBooth[] = HALL.objects
  .filter((object) => object.kind === 'booth')
  .map((object) => ({
    id: object.id,
    number: boothNumber(object),
    object,
    bounds: objectBounds(object),
  }))
  .sort((a, b) => a.number - b.number);

export const HALL_STAGES = HALL.objects.filter(
  (object) => object.kind === 'platform'
);

/** The booth number named by a query such as "23", "b23" or "gian 23". */
function boothDigits(normalized: string): string | undefined {
  return /^(?:b|booth|gian)?\s*0*(\d+)$/.exec(normalized)?.[1];
}

/** Enter opens the booth with the typed number, or else the only match. */
export function boothForEnter(
  query: string,
  matches: readonly HallBooth[]
): HallBooth | undefined {
  const digits = boothDigits(normalizeSearch(query));
  return (
    matches.find((booth) => String(booth.number) === digits) ??
    (matches.length === 1 ? matches[0] : undefined)
  );
}

/** Booth number queries ("23", "b23", "booth 23", "gian 23") match by prefix. */
export function filterBooths(
  query: string,
  t: WorldsTranslator,
  booths: readonly HallBooth[] = HALL_BOOTHS
): readonly HallBooth[] {
  const normalized = normalizeSearch(query);
  if (!normalized) return booths;
  const digits = boothDigits(normalized);
  return booths.filter((booth) =>
    digits
      ? String(booth.number).startsWith(digits)
      : normalizeSearch(t('explore.booth', { number: booth.number })).includes(
          normalized
        )
  );
}

/** Converts hall metres to percentages of the plan's width and depth. */
export function planPercent({ x, z }: Point) {
  return {
    left: (100 * x) / HALL.bounds.width,
    top: (100 * z) / HALL.bounds.depth,
  };
}

export function planBox(bounds: HallBooth['bounds']) {
  const { left, top } = planPercent(bounds.min);
  return {
    left: `${left}%`,
    top: `${top}%`,
    width: `${(100 * (bounds.max.x - bounds.min.x)) / HALL.bounds.width}%`,
    height: `${(100 * (bounds.max.z - bounds.min.z)) / HALL.bounds.depth}%`,
  };
}

export function distanceBetween(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

/** WASD and arrow keys, with north toward the top of the plan. */
export function keyDirection(key: string): readonly [number, number] | null {
  switch (key.toLowerCase()) {
    case 'w':
    case 'arrowup':
      return [0, -EXPLORE_MOVE_STEP];
    case 's':
    case 'arrowdown':
      return [0, EXPLORE_MOVE_STEP];
    case 'a':
    case 'arrowleft':
      return [-EXPLORE_MOVE_STEP, 0];
    case 'd':
    case 'arrowright':
      return [EXPLORE_MOVE_STEP, 0];
    default:
      return null;
  }
}

export type MoveCheck =
  | { status: 'clear'; to: Point }
  | { status: 'wall' }
  | { status: 'blocked'; object: WorldObject };

/**
 * Applies the same footprint test as the room before sending a move. Objects
 * the player already stands in never block, so a player can always step out.
 */
export function checkMove(from: Point, dx: number, dz: number): MoveCheck {
  const to = { x: from.x + dx, z: from.z + dz };
  if (!containsPoint(HALL.bounds, to)) return { status: 'wall' };
  const current = new Set(objectsAt(HALL, from).map((object) => object.id));
  const object = objectsAt(HALL, to).find((hit) => !current.has(hit.id));
  return object ? { status: 'blocked', object } : { status: 'clear', to };
}

export function objectLabel(object: WorldObject, t: WorldsTranslator) {
  return object.kind === 'booth'
    ? t('explore.booth', { number: boothNumber(object) })
    : t('explore.stage');
}
