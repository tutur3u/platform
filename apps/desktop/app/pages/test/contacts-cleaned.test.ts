import { expect, test } from 'bun:test';
import { contactFields } from '../../src/main/this-mac/fields';
import {
  type Contact,
  type ContactFields,
  EMPTY,
} from '../src/ui/routes/contacts/draft';
import { NotDone } from '../src/ui/routes/contacts/not-done';
import { Person } from '../src/ui/routes/contacts/person';

/** What the store keeps otherwise: spaces, empty lines, a line twice and a sign that nobody sees. */
const TYPED = {
  name: 'Anna\u0007 Mẫu',
  phones: ' 0900  000 001 \n\n0900 000 001\n0900 000 002',
  note: 'One\r\nTwo',
};
const KEPT = {
  name: 'Anna Mẫu',
  phones: '0900 000 001\n0900 000 002',
  note: 'One\nTwo',
};

/** Repairs each contact with the store's own rules. */
function mac() {
  const kept = new Map<string, Contact>();
  const sent: string[] = [];
  let clock = 0;
  let isLost = false;
  const write = async (
    name: string,
    id: string,
    fields: Partial<ContactFields>
  ) => {
    sent.push(name);
    const old = kept.get(id);
    if (name !== 'add' || !old)
      kept.set(id, {
        ...contactFields({ ...(old ?? EMPTY), ...fields }),
        id,
        changed_at: ++clock,
        deleted_at: null,
      });
    if (isLost) {
      isLost = false;
      throw new NotDone('unknown');
    }
    return { ...kept.get(id)! };
  };
  return {
    kept,
    sent,
    lose: () => {
      isLost = true;
    },
    open: () =>
      new Person(
        undefined,
        {
          add: (id, fields) => write('add', id, fields),
          change: (id, fields) => write('change', id, fields),
        },
        () => {}
      ),
  };
}
/** What the page does after a signal: it looks, and sends again what failed. */
async function look(person: Person, kept: Map<string, Contact>) {
  if (person.id) person.look({ ...kept.get(person.id)! });
  await person.again();
}

test('a new contact that the store has repaired is there once after a lost answer', async () => {
  const { kept, open, lose } = mac();
  const person = open();
  lose();
  person.edit(TYPED);
  expect(await person.flush()).toBe(false);
  await look(person, kept);
  expect([person.isDone, person.failure, kept.size]).toEqual([
    true,
    undefined,
    1,
  ]);
  expect(kept.get(person.id!)).toMatchObject(KEPT);
});
test('a change that the store has repaired is saved after a lost answer, and then it is quiet', async () => {
  const { kept, sent, open, lose } = mac();
  const person = open();
  person.edit({ name: 'Anna' });
  expect(await person.flush()).toBe(true);
  lose();
  person.edit(TYPED);
  expect(await person.flush()).toBe(false);
  await look(person, kept);
  expect([person.isDone, person.failure]).toEqual([true, undefined]);
  expect(kept.get(person.id!)).toMatchObject(KEPT);
  // The repaired words are no reason to write again.
  const count = sent.length;
  await look(person, kept);
  expect([await person.flush(), sent.length]).toEqual([true, count]);
});
