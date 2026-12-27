import { ARRANGEMENTS, type Arrangement } from './graph-arrange';
import { type FilterList, type GraphFilter, NO_FILTER } from './graph-filter';

/** What the graph shows, without how far it is zoomed. */
export interface GraphState {
  filter: GraphFilter;
  layout: Arrangement;
  /** The chosen record, and how many steps around it stay in focus. */
  chosen?: string;
  steps: number;
  /** The two ends of a path. */
  ends?: { from: string; to: string };
}
export interface SavedView extends GraphState { name: string }

export const LONGEST_NAME = 60;
const MOST_VIEWS = 30;
const MOST_VALUES = 200;
/** A stored choice holds 64 KB. */
const MOST_TEXT = 60_000;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const id = (value: unknown) => typeof value === 'string' && value && value.length <= 64 ? value : undefined;
const day = (value: unknown) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : '';

function readView(value: unknown): SavedView | undefined {
  if (!isObject(value) || typeof value.name !== 'string' || !value.name.trim()) return undefined;
  const from = isObject(value.filter) ? value.filter : {};
  const list = (key: FilterList) => Array.isArray(from[key]) ? from[key].filter((item) => typeof item === 'string').slice(0, MOST_VALUES) : [];
  const ends = isObject(value.ends) ? { from: id(value.ends.from), to: id(value.ends.to) } : undefined;
  return {
    name: value.name.trim().slice(0, LONGEST_NAME),
    filter: {
      ...NO_FILTER, types: list('types'), projects: list('projects'), tags: list('tags'), statuses: list('statuses'), links: list('links'),
      from: day(from.from), to: day(from.to), linkedOnly: from.linkedOnly === true, looseOnly: from.looseOnly === true && from.linkedOnly !== true,
    },
    layout: ARRANGEMENTS.find((item) => item === value.layout) ?? 'groups',
    steps: [1, 2, 3].find((step) => step === value.steps) ?? 0,
    ...(id(value.chosen) && { chosen: id(value.chosen) }),
    ...(ends?.from && ends.to && { ends: { from: ends.from, to: ends.to } }),
  };
}

/** The stored views. What cannot be read is left out, so one bad entry never costs the others. */
export function readViews(text: string | null): SavedView[] {
  try {
    const list: unknown = JSON.parse(text ?? '[]');
    const views = Array.isArray(list) ? list.flatMap((item) => readView(item) ?? []) : [];
    return views.filter((view, index) => views.findIndex((other) => sameName(other.name, view.name)) === index).slice(0, MOST_VIEWS);
  } catch {
    return [];
  }
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
/** Adds a view, or replaces the one of that name in its place. Undefined when there is no room for it. */
export function addView(views: SavedView[], view: SavedView): SavedView[] | undefined {
  const at = views.findIndex((item) => sameName(item.name, view.name));
  const next = at < 0 ? [...views, view] : views.with(at, view);
  return next.length <= MOST_VIEWS && JSON.stringify(next).length <= MOST_TEXT ? next : undefined;
}

/** Whether a view is what the graph shows now. */
export const isShown = (view: GraphState, now: GraphState) => {
  const key = ({ filter, layout, chosen, steps, ends }: GraphState) => {
    const lists = [filter.types, filter.projects, filter.tags, filter.statuses, filter.links].map((list) => [...list].sort());
    return JSON.stringify([lists, filter.from, filter.to, filter.linkedOnly, filter.looseOnly, layout, chosen ?? '', steps, ends?.from ?? '', ends?.to ?? '']);
  };
  return key(view) === key(now);
};
