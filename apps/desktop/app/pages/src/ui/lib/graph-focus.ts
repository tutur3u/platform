import type { GraphSearch } from '../components/graph-view';
import { GRAPH_MOST, parseGraphSearch } from './graph-search';

export { GRAPH_MOST };

/** The address part that shows these records in Graph, or nothing while Graph cannot open on a record. */
export function graphFocus(ids: string[]): GraphSearch | undefined {
  const search: GraphSearch & { focus?: unknown } = parseGraphSearch({ focus: ids.slice(0, GRAPH_MOST).join(',') });
  return search.focus ? search : undefined;
}
