import { ICONS } from '../../page/icons.ts';
import type { AppId } from '../../shared/apps/list.ts';
import {
  NOT_IN_SIDE_TEXT,
  searchWords,
  SIDE_COLOURS,
  SIDE_LIMITS,
  type SideAction,
  type SideEnd,
  type SideEvent,
  type SideGroup,
  type SideList,
  type SideRow,
} from '../../shared/side/list.ts';

/** Never says what was wrong: the list holds titles of the person. */
class Refused extends Error {}
function need(isRight: boolean): asserts isRight {
  if (!isRight) throw new Refused('A list was refused');
}

type Fields = Record<string, unknown>;
function fields(value: unknown): Fields {
  need(typeof value === 'object' && value !== null && !Array.isArray(value));
  return value as Fields;
}

function text(value: unknown, most: number = SIDE_LIMITS.text): string {
  need(typeof value === 'string' && value.trim() !== '');
  need(value.length <= most && !NOT_IN_SIDE_TEXT.test(value));
  return value;
}
const id = (value: unknown) => text(value, SIDE_LIMITS.id);

function flag(value: unknown): boolean {
  need(typeof value === 'boolean');
  return value;
}

function oneOf<T extends string>(value: unknown, all: readonly T[]): T {
  const found = all.find((one) => one === value);
  need(found !== undefined);
  return found;
}

function some<T>(value: unknown, most: number, read: (one: unknown) => T): T[] {
  need(Array.isArray(value) && value.length <= most);
  // A gap in an array is no value, and `map` would skip it.
  return Array.from(value as unknown[], read);
}

/** What is not given stays away. Everything else has to be right. */
const given = <T>(value: unknown, read: (value: unknown) => T) =>
  value === undefined ? undefined : read(value);

function withoutUnset<T extends SideRow | SideGroup>(item: T): T {
  for (const key in item) {
    if (item[key] === undefined) delete item[key];
  }
  return item;
}

function action(value: unknown): SideAction {
  const one = fields(value);
  return {
    id: id(one.id),
    text: text(one.text),
    isDanger: given(one.isDanger, flag),
    isOff: given(one.isOff, flag),
    isDelete: given(one.isDelete, flag),
  };
}

const MARKS = ['new', 'busy', 'pinned', 'failed'] as const;
function end(value: unknown): SideEnd {
  const one = fields(value);
  return {
    shown: given(one.shown, text),
    mark: given(one.mark, (mark) => oneOf(mark, MARKS)),
    said: text(one.said),
  };
}

const ICON_NAMES = Object.keys(ICONS) as (keyof typeof ICONS)[];
function initials(value: unknown): string {
  const all = text(value);
  need(Array.from(all.normalize('NFC')).length <= SIDE_LIMITS.initials);
  return all;
}
function depth(value: unknown): number {
  need(Number.isInteger(value));
  const deep = value as number;
  need(deep >= 0 && deep <= SIDE_LIMITS.depth);
  return deep;
}

/** Copies the known fields of a list, or throws. No other field gets further. */
function read(value: unknown, app: AppId): SideList {
  const list = fields(value);
  need(list.app === app);
  const menus = given(list.menus, (all) => {
    const names = Object.entries(fields(all));
    need(names.length <= SIDE_LIMITS.menus);
    return new Map(
      names.map(([name, value]) => {
        const actions = some(value, SIDE_LIMITS.actions, action);
        need(new Set(actions.map((one) => one.id)).size === actions.length);
        need(actions.filter((one) => one.isDelete).length <= 1);
        return [id(name), actions] as const;
      })
    );
  });
  const menu = (name: unknown) => {
    const known = id(name);
    need(menus?.has(known) === true);
    return known;
  };
  const ids = new Set<string>();
  const newId = (value: unknown) => {
    const one = id(value);
    need(!ids.has(one));
    ids.add(one);
    return one;
  };
  let rows = 0;
  const row = (value: unknown): SideRow => {
    rows += 1;
    need(rows <= SIDE_LIMITS.rows);
    const one = fields(value);
    return withoutUnset({
      id: newId(one.id),
      text: text(one.text),
      line: given(one.line, text),
      icon: given(one.icon, (icon) => oneOf(icon, ICON_NAMES)),
      initials: given(one.initials, initials),
      colour: given(one.colour, (colour) => oneOf(colour, SIDE_COLOURS)),
      end: given(one.end, end),
      depth: given(one.depth, depth),
      isFolded: given(one.isFolded, flag),
      menu: given(one.menu, menu),
    });
  };
  const group = (value: unknown): SideGroup => {
    const one = fields(value);
    return withoutUnset({
      id: newId(one.id),
      text: given(one.text, text),
      isFolded: given(one.isFolded, flag),
      end: given(one.end, end),
      menu: given(one.menu, menu),
      rows: some(one.rows, SIDE_LIMITS.rows, row),
    });
  };
  return {
    app,
    name: text(list.name),
    create: given(list.create, action),
    search: given(list.search, (value) => {
      const one = fields(value);
      const { answers } = one;
      need(typeof answers === 'string' && answers.length <= SIDE_LIMITS.search);
      need(!NOT_IN_SIDE_TEXT.test(answers));
      const clears = given(one.clears, (count) => {
        need(Number.isSafeInteger(count));
        return count as number;
      });
      return { label: text(one.label), answers, clears };
    }),
    isLoading: given(list.isLoading, flag),
    message: given(list.message, (value) => {
      const one = fields(value);
      return {
        text: text(one.text, SIDE_LIMITS.message),
        isFault: given(one.isFault, flag),
        action: given(one.action, action),
      };
    }),
    groups: some(list.groups, SIDE_LIMITS.groups, group),
    hint: given(list.hint, text),
    selected: given(list.selected, id),
    heard: given(list.heard, text),
    menus: menus && Object.fromEntries(menus),
  };
}

/** The list of this app, or null if anything in it is not as agreed. */
export function sideListOf(value: unknown, app: AppId): SideList | null {
  try {
    const list = read(value, app);
    const bytes = Buffer.byteLength(JSON.stringify(list));
    return bytes <= SIDE_LIMITS.bytes ? list : null;
  } catch {
    return null;
  }
}

/** The row or the group with this id. */
export const partOf = (list: SideList, id: string) =>
  list.groups.find((group) => group.id === id) ??
  list.groups.flatMap(({ rows }) => rows).find((row) => row.id === id);

/** What can be chosen for this row or group now. */
export function actionsOf(list: SideList, id: string): SideAction[] {
  const menu = partOf(list, id)?.menu;
  const { menus = {} } = list;
  return menu !== undefined && Object.hasOwn(menus, menu)
    ? (menus[menu] ?? [])
    : [];
}

/** What the sidebar's page says was done, if this list offers it. */
export function sideEventOf(value: unknown, list: SideList): SideEvent | null {
  if (typeof value !== 'object' || value === null) return null;
  const event = value as Fields;
  const { is, id, action } = event;
  const isOn = (one: SideAction | undefined) =>
    one !== undefined && one.id === action && !one.isOff;
  if (is === 'do')
    return typeof action === 'string' &&
      (isOn(list.create) || isOn(list.message?.action))
      ? { is, action }
      : null;
  if (is === 'search')
    return list.search && typeof event.text === 'string'
      ? { is, text: searchWords(event.text) }
      : null;
  if (typeof id !== 'string') return null;
  if (is === 'open')
    return list.groups.some(({ rows }) => rows.some((row) => row.id === id))
      ? { is, id }
      : null;
  if (is === 'menu')
    return typeof action === 'string' && actionsOf(list, id).some(isOn)
      ? { is, id, action }
      : null;
  const { isFolded } = event;
  return is === 'fold' &&
    typeof isFolded === 'boolean' &&
    partOf(list, id)?.isFolded === !isFolded
    ? { is, id, isFolded }
    : null;
}
