import { queryOptions } from '@tanstack/react-query';
import { call } from '../../this-mac';
import { NotDone } from './not-done';

/** Forms are kept by the app itself, on this Mac. Trying a form out keeps no answers, and there is no call for them. */
async function ask<Value>(name: string, value: object = {}): Promise<Value> {
  const answer = await call(name, value).catch(() => ({
    ok: false as const,
    why: 'failed' as const,
  }));
  if (answer.ok) return answer.value as Value;
  throw new NotDone(
    answer.why === 'not-allowed' && answer.field === 'id' ? 'gone' : answer.why
  );
}

const kind = 'form';
export interface Row {
  id: string;
  title: string;
  changed_at: number;
}
export interface Kept {
  id: string;
  title: string;
  content: string;
  changed_at: number;
  deleted_at?: number | null;
}
export const formsKey = ['this-mac', 'forms'] as const;
export const formsQuery = queryOptions({
  queryKey: formsKey,
  queryFn: () => ask<Row[]>('forms'),
});
/** Null for a form in the trash too: it can't be changed there. */
export const readKept = async (id: string) => {
  const kept = await ask<Kept | null>('read', { kind, id });
  return kept?.deleted_at ? null : kept;
};
/** With the same `id` it is added only once, however often somebody tries. */
export const addForm = (
  fields: Pick<Kept, 'title' | 'content'>,
  id: string = crypto.randomUUID()
) =>
  ask<Kept>('add', {
    kind,
    id,
    fields: { ...fields, parent: null, position: 0, archived: 0 },
  });
/** Refused when somebody else, such as a second window, has changed the form since `seen`. */
export const changeForm = (
  id: string,
  seen: number,
  fields: Pick<Kept, 'title' | 'content'>
) => ask<Kept>('changeSeen', { kind, id, fields, seen });
export const removeForm = (id: string) => ask<unknown>('remove', { kind, id });
export const bringFormBack = (id: string) =>
  ask<unknown>('bringBack', { kind, id });
