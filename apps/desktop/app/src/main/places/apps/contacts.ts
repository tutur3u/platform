import type { PlaceApp } from '../app.ts';
import {
  array,
  count,
  fixed,
  id,
  object,
  scoped,
  text,
} from './directory-values.ts';

const path = '/api/v1/workspaces/:workspace/users';
const limit = 50;

// Project only what the directory displays. Redacted fields stay absent on screen.
function person(value: unknown, workspace: string) {
  const user = scoped(value, workspace);
  const nameHidden =
    !Object.hasOwn(user, 'display_name') || !Object.hasOwn(user, 'full_name');
  const privateHidden = ['email', 'phone', 'address'].some(
    (key) => !Object.hasOwn(user, key)
  );
  const row = fixed(user.id, {
    nameHidden,
    privateHidden,
    name: text(user.display_name) || text(user.full_name),
    email: text(user.email),
    phone: text(user.phone),
    address: text(user.address),
    archived: user.archived === true,
  });
  if (nameHidden) row.locked.name = 'hidden';
  if (privateHidden) {
    for (const key of ['email', 'phone', 'address']) row.locked[key] = 'hidden';
  }
  return row;
}

export const contacts: PlaceApp = {
  app: 'contacts',
  routes: {
    people: {
      method: 'GET',
      on: 'web',
      path,
      query: { from: 'count', limit: 'count' },
    },
    person: {
      method: 'GET',
      on: 'web',
      path: `${path}/:person`,
      parts: { person: 'id' },
    },
  },
  lists: {
    people: {
      given: { from: 'count' },
      async run(ask, given) {
        const from = count(given.from ?? 0);
        const reply = object(await ask('people', { from, limit }));
        const total = count(reply.count);
        const rows = array(reply.data).map((user) => ({
          kind: 'person',
          ...person(user, ask.workspace),
        }));
        if (
          rows.length > limit ||
          (!rows.length && from < total) ||
          (rows.length > 0 && from + rows.length > total)
        ) {
          throw new Error('Incomplete directory');
        }
        const end = from + rows.length;
        return { rows, next: end < total ? String(end) : null };
      },
    },
  },
  kinds: {
    person: {
      notices: 'app',
      async load(ask, key) {
        const users = array(await ask('person', { person: id(key) }));
        if (!users.length) return null;
        const row = person(users[0], ask.workspace);
        if (users.length !== 1 || row.id !== key)
          throw new Error('Unexpected person');
        return row;
      },
    },
  },
};
