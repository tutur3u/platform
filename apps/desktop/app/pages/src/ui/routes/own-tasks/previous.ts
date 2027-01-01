import type { QueryClient } from '@tanstack/react-query';
import type { Source } from '../../../../../src/shared/places/contract';
import {
  type Counts, countsQuery, type List, listsQuery, rowsQuery, type TaskRow,
} from './calls';
import { tasksIn } from './workspace';

/** Require every board and page. Missing pages cannot stand for empty lists. */
export async function previousTasks(source: Source, signal: AbortSignal) {
  const before = source.before?.bind(source);
  if (!before || source.place.is !== 'workspace') return null;
  let at = Infinity;
  const old = tasksIn({
    ...source,
    async list(list, given = {}) {
      signal.throwIfAborted();
      const answer = await before({ list, given });
      signal.throwIfAborted();
      if (!answer || !('rows' in answer.value)) return { is: 'gone' };
      at = Math.min(at, answer.at);
      return { is: 'here', value: answer.value };
    },
  });
  try {
    const lists = await old.ask('lists', {}) as List[];
    const counts = await old.ask('counts', {}) as Counts;
    const rows = await old.ask('tasks', { show: 'open' }) as TaskRow[];
    return { at, lists, counts, rows };
  } catch {
    return null;
  } finally {
    old.stop();
  }
}

export function showPreviousTasks(
  client: QueryClient,
  key: string,
  previous: Awaited<ReturnType<typeof previousTasks>>
) {
  if (!previous) return;
  const { lists, counts, rows, at: updatedAt } = previous;
  client.setQueryData(listsQuery(key).queryKey, lists, { updatedAt });
  client.setQueryData(countsQuery(key).queryKey, counts, { updatedAt });
  client.setQueryData(rowsQuery(key, 'open').queryKey, rows, { updatedAt });
}
