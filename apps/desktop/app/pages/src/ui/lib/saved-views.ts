import { useSyncExternalStore } from 'react';
import { readPreference, writePreference } from '../preferences';
import { type ListSearch, parseList } from './explorer-query';

/** A list as someone left it, under a name. It is kept with this project's other choices, not with its records. */
export interface SavedView {
  id: string;
  name: string;
  /** The collection it shows, or none for every record. */
  collection?: string;
  search: ListSearch & { tag?: string; status?: 'open' | 'overdue' | 'done' };
}

const KEY = 'lumen.explorerViews';
export const VIEW_LIMIT = 40;
export const VIEW_NAME = 60;
const listeners = new Set<() => void>();

export function parseViews(stored: string | null): SavedView[] {
  try {
    const rows: unknown = JSON.parse(stored ?? '[]');
    return Array.isArray(rows) ? rows.flatMap((row): SavedView[] => {
      if (typeof row?.id !== 'string' || typeof row.name !== 'string' || !row.name.trim() || typeof row.search !== 'object' || !row.search) return [];
      const { tag, status } = row.search;
      return [{
        id: row.id, name: row.name.slice(0, VIEW_NAME), ...(typeof row.collection === 'string' ? { collection: row.collection } : {}),
        search: {
          ...parseList(row.search), ...(typeof tag === 'string' ? { tag } : {}),
          ...(status === 'open' || status === 'overdue' || status === 'done' ? { status } : {}),
        },
      }];
    }).slice(0, VIEW_LIMIT) : [];
  } catch {
    return [];
  }
}

const read = () => readPreference(KEY) ?? '[]';
function write(views: SavedView[]) {
  writePreference(KEY, JSON.stringify(views));
  for (const listener of listeners) listener();
}

export const removeView = (id: string) => write(parseViews(read()).filter((view) => view.id !== id));
/** Puts back a view that was just removed, in its old place. */
export function restoreView(view: SavedView, at: number) {
  const views = parseViews(read()).filter((item) => item.id !== view.id);
  views.splice(at, 0, view);
  write(views);
}
export function saveView(view: Omit<SavedView, 'id'>) {
  const saved = { ...view, name: view.name.trim().slice(0, VIEW_NAME), id: crypto.randomUUID() };
  write([...parseViews(read()), saved]);
  return saved;
}

export function useSavedViews() {
  const stored = useSyncExternalStore((notify) => {
    listeners.add(notify);
    return () => listeners.delete(notify);
  }, read);
  return parseViews(stored);
}

const stable = (value: unknown): string => JSON.stringify(value, (_, item) =>
  item && typeof item === 'object' && !Array.isArray(item) ? Object.fromEntries(Object.entries(item).filter(([, part]) => part !== undefined).sort(([a], [b]) => a < b ? -1 : 1)) : item);
/** Whether the page shows exactly what the view kept. */
export const sameView = (view: SavedView, collection: string | undefined, search: SavedView['search']) =>
  view.collection === collection && stable(view.search) === stable(search);
