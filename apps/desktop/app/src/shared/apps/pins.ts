import { type AppId, isAppId } from './list.ts';

/**
 * The apps a person keeps in the bar, in their order. Home, Apps and Settings
 * have fixed places and are no part of it. With an account a person may keep
 * other apps, so there are two lists.
 */
export type Pins = { out: AppId[]; in: AppId[] };
export type Side = keyof Pins;

const FIRST: readonly AppId[] = ['tasks', 'calendar'];

export const firstPins = (): Pins => ({ out: [...FIRST], in: [...FIRST] });

/** Stands in the file since the bar starts with these two apps. */
const SINCE = 3;
/** The start before that. Changing one side wrote the other one as it was. */
const OLD_OUT: readonly AppId[] = ['tasks', 'calendar', 'lumen'];
const OLD_IN: readonly AppId[] = [
  ...OLD_OUT,
  'chat',
  'meet',
  'mail',
  'drive',
  'docs',
  'contacts',
  'finance',
  'forms',
];
const BEFORE = { out: OLD_OUT, in: OLD_IN };

export const savedPins = (pins: Pins): string =>
  JSON.stringify({ since: SINCE, out: pins.out, in: pins.in });

/**
 * From a file: unknown and repeated apps go, a missing list starts again. So
 * does the old start in an older file, because nobody chose it. A new pin goes
 * to the end, so what stands after the old start was chosen, and stays.
 */
export function readPins(saved: unknown): Pins {
  const first = firstPins();
  if (typeof saved !== 'object' || saved === null) return first;
  const file = saved as Record<string, unknown>;
  const list = (side: Side) => {
    const value = file[side];
    if (!Array.isArray(value)) return first[side];
    const apps = [
      ...new Set(
        value.map((id) => (id === 'research' ? 'lumen' : id)).filter(isAppId)
      ),
    ];
    const old = BEFORE[side];
    const isOldStart =
      file.since !== 2 &&
      file.since !== SINCE &&
      !value.includes('research') &&
      old.every((app, at) => apps[at] === app);
    const chosen = isOldStart
      ? [...first[side], ...apps.slice(old.length)]
      : apps;
    // Before separate pins, the signed-out Chat tile opened local Lumen.
    if (side === 'out' && file.since !== SINCE)
      return [
        ...new Set(
          chosen.map((app) => (app === 'chat' ? ('lumen' as const) : app))
        ),
      ];
    return chosen;
  };
  return { out: list('out'), in: list('in') };
}

/** A new pin shows with and without an account. Removing asks only here. */
export function pin(pins: Pins, side: Side, app: AppId, on: boolean): Pins {
  if (!on)
    return { ...pins, [side]: pins[side].filter((other) => other !== app) };
  const add = (list: AppId[]) => (list.includes(app) ? list : [...list, app]);
  return { out: add(pins.out), in: add(pins.in) };
}

/** Moves a pinned app to a place counted from 0; too far means the end. */
export function move(pins: Pins, side: Side, app: AppId, place: number): Pins {
  const list = pins[side];
  if (!list.includes(app) || !Number.isSafeInteger(place)) return pins;
  const rest = list.filter((other) => other !== app);
  rest.splice(Math.max(0, place), 0, app);
  return { ...pins, [side]: rest };
}
