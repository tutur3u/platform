import type { Moment } from './moments';
import type { Grouping } from './views';

export const ALL = 'all';

export interface Group {
  /** YYYY-MM, YYYY, ALL for a short timeline without groups, or nothing for what has no date. */
  key: string;
  items: Moment[];
}

/** So few dates are read at a glance and need no groups. */
const FEW = 8;

/** Dated texts by month, or by year when they reach over more than a year of months. The order within a day stays as written. */
export function groupMoments(items: Moment[], grouping: Grouping = 'auto', oldest = false): Group[] {
  const dated = items.filter((item) => item.when).map((item, at) => ({ item, at }));
  const months = new Set(dated.map(({ item }) => item.when!.start.slice(0, 7)));
  const size = grouping === 'year' || (grouping === 'auto' && months.size > 12) ? 4 : 7;
  dated.sort((a, b) => (a.item.when!.start < b.item.when!.start ? -1 : a.item.when!.start > b.item.when!.start ? 1 : 0) * (oldest ? 1 : -1) || a.at - b.at);
  if (grouping === 'auto' && items.length <= FEW) return [{ key: ALL, items: [...dated.map(({ item }) => item), ...items.filter((item) => !item.when)] }];
  const groups = new Map<string, Moment[]>();
  for (const { item } of dated) {
    const key = item.when!.start.slice(0, item.when!.exact === 'year' ? 4 : size);
    const group = groups.get(key);
    if (group) group.push(item); else groups.set(key, [item]);
  }
  const undated = items.filter((item) => !item.when);
  return [...groups].map(([key, list]) => ({ key, items: list })).concat(undated.length ? [{ key: '', items: undated }] : []);
}

/** The groups that start open: the first ones, until there is enough to read. */
export function openAtFirst(groups: Group[], enough = 8) {
  const open = new Set<string>();
  let shown = 0;
  for (const group of groups) {
    if (shown && shown + group.items.length > enough) break;
    open.add(group.key);
    shown += group.items.length;
  }
  return open;
}
