import { KINDS } from '../../review/types';
import type { GraphSearch } from '../components/graph-view';

const [CONNECT, ...OTHERS] = KINDS;
const REVIEWS = [CONNECT, 'saved', ...OTHERS] as const;
const VIEWS = ['map', 'links', 'matrix'] as const;
/** Graph highlights at most this many records from one link. */
export const GRAPH_MOST = 200;

/** The address can say anything, so only what looks like an id gets through. */
const parseFocus = (value: unknown) => typeof value !== 'string' ? undefined
  : [...new Set(value.slice(0, GRAPH_MOST * 80).split(',').filter((id) => /^[\w-]{1,64}$/.test(id)))].slice(0, GRAPH_MOST).join() || undefined;

/** The id of a folder or zip, or nothing when it does not look like one. */
export const parseSource = (value: unknown) => typeof value === 'string' && /^[\w-]{1,64}$/.test(value) ? value : undefined;

/** Reads Graph's address without loading Graph itself. */
export const parseGraphSearch = (search: Record<string, unknown>): GraphSearch => ({
  view: VIEWS.find((item) => item === search.view), review: REVIEWS.find((item) => item === search.review),
  focus: parseFocus(search.focus), source: parseSource(search.source),
});
