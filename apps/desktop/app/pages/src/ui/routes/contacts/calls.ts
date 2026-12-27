import { queryOptions } from '@tanstack/react-query';
import { call } from '../../this-mac';
import type { Contact, ContactFields, Row } from './draft';
import { NotDone } from './not-done';

/** Contacts are kept by the app itself, on this Mac. Nothing here goes to the engine or the internet. */
async function ask<Value>(name: string, value: object = {}): Promise<Value> {
  const answer = await call(name, value);
  if (answer.ok) return answer.value as Value;
  throw new NotDone(
    answer.why === 'changed' ? 'failed' : answer.why,
    answer.field
  );
}

const kind = 'contact';
/** The app answers with this many at most. */
export const MOST = 2_000;
/** A search answers with this many at most. */
export const MOST_FOUND = 50;
export const contactsKey = ['this-mac', 'contacts'] as const;
/** All of them, or those that match. */
export const contactsQuery = (typed: string) =>
  queryOptions({
    queryKey: [...contactsKey, typed],
    queryFn: async ({ signal }) => {
      if (!typed) return ask<Row[]>('contacts');
      // The app gives up a search when another one begins. That is no answer, so nothing may be kept as "nobody".
      for (;;) {
        const found = await ask<Row[] | null>('findContacts', { typed });
        if (found) return found;
        signal.throwIfAborted();
      }
    },
  });
export const readContact = (id: string) =>
  ask<Contact | null>('read', { kind, id });
/** The page chooses the ID. When it asks again because no answer came, nothing is added twice. */
export const addContact = (id: string, fields: ContactFields) =>
  ask<Contact>('add', { kind, id, fields });
export const changeContact = (id: string, fields: Partial<ContactFields>) =>
  ask<Contact>('change', { kind, id, fields });
export const removeContact = (id: string) =>
  ask<unknown>('remove', { kind, id });
export const bringContactBack = (id: string) =>
  ask<unknown>('bringBack', { kind, id });
