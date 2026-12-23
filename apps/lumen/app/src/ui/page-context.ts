import { useEffect, useRef, useSyncExternalStore } from 'react';
import { shorten } from '../chat-page/shorten';
import { PAGE_FIELDS, PAGE_ID, PAGE_IDS, PAGE_KEY, PAGE_TEXT, type PageFilters, type PageRef } from '../chat-page/types';

/**
 * What the person has in front of them, in one place. A page says it with `usePageContext`, and the small window over it
 * reads it. Ids and filter values only: the server looks up the rest.
 */
interface State { page?: PageRef; removed: boolean }
let state: State = { removed: false };
/** The page that is open. A page that closes late must not clear the one after it. */
let owner: object | undefined;
const listeners = new Set<() => void>();
const update = (next: State) => {
  if (next.page === state.page && next.removed === state.removed) return;
  state = next;
  for (const listener of [...listeners]) listener();
};
const watch = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

/** For the page that is open. What was removed stays removed until the person goes somewhere else. */
export function usePageContext(page: PageRef | undefined) {
  const key = page ? JSON.stringify(page) : '';
  const self = useRef({});
  useEffect(() => {
    const me = self.current;
    return () => { if (owner === me) { owner = undefined; update({ removed: false }); } };
  }, []);
  useEffect(() => {
    const here = owner === self.current;
    owner = self.current;
    update({ page: key ? JSON.parse(key) as PageRef : undefined, removed: here && state.removed });
  }, [key]);
}
/** What the open page shows, and whether the person took it out of their questions. */
export const usePageShown = () => useSyncExternalStore(watch, () => state);
export const removePage = (removed = true) => update({ ...state, removed });

/**
 * The address can hold anything. What the server would refuse leaves the page out as a whole, so it never stops a question
 * and the chip never says more than was sent. Only a long search is shortened instead.
 */
const isId = (id: string) => id.length > 0 && id.length <= PAGE_ID;
const isText = (text?: string) => text === undefined || (text.length > 0 && text.length <= PAGE_TEXT);
const fits = ({ q, tag, f = {} }: PageFilters) => isText(q) && isText(tag) && Object.keys(f).length <= PAGE_FIELDS && Object.entries(f).every(([key, { in: any = [], from, to, text }]) =>
  PAGE_KEY.test(key) && any.length <= 200 && any.every((value) => value.length <= PAGE_TEXT) && isText(from) && isText(to) && isText(text));
const picked = (kind: 'selected' | 'focus', ids: readonly string[]): PageRef | undefined => !ids.every(isId) ? undefined
  : ids.length === 1 ? { kind: 'record', id: ids[0]! } : { kind, ids: ids.slice(0, PAGE_IDS), ...(ids.length > PAGE_IDS ? { of: ids.length } : {}) };

/** A list of records: the open one, then what is ticked, then the dataset with its filters. */
export function listPage({ record, selected, dataset, q, f, tag, status }: { record?: string; selected?: readonly string[]; dataset?: string } & PageFilters): PageRef | undefined {
  if (record) return isId(record) ? { kind: 'record', id: record } : undefined;
  if (selected?.length) return picked('selected', selected);
  const words = q?.trim();
  const filters = shorten<PageFilters>({ ...(words ? { q: words } : {}), ...(tag ? { tag } : {}), ...(status ? { status } : {}), ...(f && Object.keys(f).length ? { f } : {}) });
  // Every record there is says nothing about a question.
  return (dataset ? isId(dataset) : Object.keys(filters).length) && fits(filters) ? { kind: 'dataset', ...(dataset ? { dataset } : {}), ...filters } : undefined;
}

/** The graph: the chosen record, or the records in focus around it, on a path or as a group. Otherwise the dataset it is limited to. */
export function graphPage({ chosen, focus, collection }: { chosen?: string; focus: ReadonlySet<string> | null; collection: string }): PageRef | undefined {
  if (focus?.size) return picked('focus', [...focus]);
  if (chosen) return { kind: 'record', id: chosen };
  return collection ? { kind: 'dataset', dataset: collection } : undefined;
}
