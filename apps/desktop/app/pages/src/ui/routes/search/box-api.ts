import { queryOptions } from '@tanstack/react-query';
import type { AppId } from '../../../../../src/shared/apps/list';
import type { BoxFound } from '../../../../../src/shared/search/found';
import { call } from '../../this-mac';
import type { Row } from './model';

/** Null means that a newer search took its place. For the newest one that passes. */
const TRIES = 3;

async function searchHere(typed: string): Promise<BoxFound[]> {
  for (let tried = 0; tried < TRIES; tried += 1) {
    const answer = await call('search.here', { typed });
    if (!answer.ok) throw new Error(answer.why);
    if (answer.value) return answer.value as BoxFound[];
  }
  throw new Error('failed');
}

/** What was typed is only in the memory of this page, which ends with the box. */
export const hereQuery = (typed: string) =>
  queryOptions({
    queryKey: ['box', 'here', typed],
    queryFn: () => searchHere(typed),
    enabled: typed !== '',
    // The last results stay until the new ones are there.
    placeholderData: (last) => last,
    gcTime: 0,
    staleTime: 0,
    retry: false,
  });

export const pinsQuery = queryOptions({
  queryKey: ['box', 'pins'],
  async queryFn() {
    const answer = await call('search.pins');
    if (!answer.ok) throw new Error(answer.why);
    return answer.value as AppId[];
  },
  retry: false,
});

export const closeBox = () => void call('search.close');

/** Only just after a click or Enter. The box closes, and the place opens behind it. */
export async function openRow(row: Row): Promise<boolean> {
  const answer = row.found
    ? await call('search.open', { kind: row.found.kind, id: row.found.id })
    : await call('search.app', { app: row.app });
  return answer.ok;
}
