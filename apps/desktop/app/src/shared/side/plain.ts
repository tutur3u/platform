/**
 * Makes a list of texts that the main process takes. For every page that gives
 * one, so this imports nothing of any page.
 */
import {
  NOT_IN_SIDE_TEXT,
  SIDE_LIMITS,
  type SideAction,
  type SideEnd,
  type SideGroup,
  type SideList,
  type SideRow,
  searchWords,
} from './list.ts';

const REFUSED = new RegExp(NOT_IN_SIDE_TEXT.source, 'gu');
const clean = (text: string) =>
  text.replace(REFUSED, ' ').replace(/\s+/g, ' ').trim();

/** One odd or very long title must not cost the whole list. '' if nothing is left. */
export function plain(text = '', most: number = SIDE_LIMITS.text): string {
  const all = clean(text);
  return all.length <= most ? all : `${clean(all.slice(0, most - 1))}…`;
}
/** The main process takes no empty text. An app has better words, such as "Untitled". */
const given = (text: string, most?: number) => plain(text, most) || '…';
const maybe = (text?: string, most?: number) => plain(text, most) || undefined;

const plainAction = (action: SideAction): SideAction => ({
  ...action,
  text: given(action.text),
});

const plainEnd = (end: SideEnd, most?: number): SideEnd => ({
  ...end,
  shown: maybe(end.shown, most),
  said: given(end.said, most),
});

const plainRow = (row: SideRow, most: number): SideRow => ({
  ...row,
  text: given(row.text, most),
  line: maybe(row.line, most),
  initials:
    Array.from(plain(row.initials).normalize('NFC'))
      .slice(0, SIDE_LIMITS.initials)
      .join('') || undefined,
  end: row.end && plainEnd(row.end, most),
});

const plainGroup = (group: SideGroup, most: number): SideGroup => ({
  ...group,
  text: maybe(group.text),
  end: group.end && plainEnd(group.end),
  rows: group.rows.map((row) => plainRow(row, most)),
});

const shaped = (list: SideList, most: number): SideList => ({
  ...list,
  name: given(list.name),
  create: list.create && plainAction(list.create),
  search: list.search && {
    ...list.search,
    label: given(list.search.label),
    answers: searchWords(list.search.answers),
  },
  message: list.message && {
    ...list.message,
    text: given(list.message.text, SIDE_LIMITS.message),
    action: list.message.action && plainAction(list.message.action),
  },
  groups: list.groups.map((group) => plainGroup(group, most)),
  hint: maybe(list.hint),
  heard: maybe(list.heard),
  menus:
    list.menus &&
    Object.fromEntries(
      Object.entries(list.menus).map(([name, actions]) => [
        name,
        actions.map(plainAction),
      ])
    ),
});

const SHORT = 60;
const bytesOf = (list: SideList) =>
  new TextEncoder().encode(JSON.stringify(list)).length;

/**
 * The same list with texts the main process takes. Thousands of rows with very
 * long texts can be too much together, so then all rows are cut shorter.
 */
export function plainList(list: SideList): SideList {
  const whole = shaped(list, SIDE_LIMITS.text);
  return bytesOf(whole) <= SIDE_LIMITS.bytes ? whole : shaped(list, SHORT);
}
