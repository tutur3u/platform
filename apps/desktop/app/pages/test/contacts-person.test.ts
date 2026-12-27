import { expect, test } from 'bun:test';
import {
  type Contact,
  type ContactFields,
  EMPTY,
} from '../src/ui/routes/contacts/draft';
import { NotDone } from '../src/ui/routes/contacts/not-done';
import { type Calls, PAUSE, Person } from '../src/ui/routes/contacts/person';

const anna: Contact = {
  ...EMPTY,
  name: 'Anna Mẫu',
  id: 'a',
  changed_at: 1,
  deleted_at: null,
};
const wait = (time: number) => new Promise((done) => setTimeout(done, time));

/** A Mac that takes its time. `fail` is what goes wrong with the next writes: `unknown` keeps the entry all the same, `lost` doesn't. */
function mac(...contacts: Contact[]) {
  const kept = new Map(contacts.map((one) => [one.id, one]));
  const sent: [string, string, Partial<ContactFields>][] = [];
  const fail: (NotDone['why'] | 'lost')[] = [];
  let clock = 10;
  const put = (id: string, fields: Partial<ContactFields>) => {
    const next = {
      ...(kept.get(id) ?? { ...EMPTY, id, deleted_at: null }),
      ...fields,
      changed_at: ++clock,
    };
    kept.set(id, next);
    return next;
  };
  const write = async (
    name: string,
    id: string,
    fields: Partial<ContactFields>
  ) => {
    sent.push([name, id, fields]);
    await wait(20);
    const why = fail.shift();
    if (why === 'lost') throw new NotDone('unknown');
    if (why && why !== 'unknown') throw new NotDone(why);
    const answer =
      name === 'add' && kept.has(id) ? kept.get(id)! : put(id, fields);
    if (why) throw new NotDone(why);
    return { ...answer };
  };
  const calls: Calls = {
    add: (id, fields) => write('add', id, fields),
    change: (id, fields) => write('change', id, fields),
  };
  return {
    kept,
    sent,
    fail,
    put,
    open: (contact?: Contact) => new Person(contact, calls, () => {}),
  };
}

test('it saves itself a moment after the last key', async () => {
  const { kept, sent, open } = mac(anna);
  const person = open(anna);
  person.edit({ note: 'H' });
  person.edit({ note: 'Hello' });
  expect([person.isWaiting, person.isDone, sent.length]).toEqual([
    true,
    false,
    0,
  ]);
  await wait(PAUSE + 150);
  expect(sent).toEqual([['change', 'a', { note: 'Hello' }]]);
  expect(kept.get('a')!.note).toBe('Hello');
  expect(person.isDone).toBe(true);
});

test('what is typed while it saves is saved too', async () => {
  const { kept, sent, open } = mac();
  const person = open();
  person.edit({ name: 'Bì' });
  const done = person.flush();
  // The first letters are on their way.
  await wait(5);
  expect(sent.length).toBe(1);
  person.edit({ name: 'Bình', note: 'Hello' });
  expect(await done).toBe(true);
  expect(sent.map(([name]) => name)).toEqual(['add', 'change']);
  expect(kept.size).toBe(1);
  expect(kept.get(person.id!)).toMatchObject({ name: 'Bình', note: 'Hello' });
});

test('half a birthday holds back only itself', async () => {
  const { kept, sent, open } = mac(anna);
  const person = open(anna);
  person.edit({ birthday: '4 m', note: 'Hello' });
  expect([person.isHeld, person.isWaiting, person.canFinish]).toEqual([
    true,
    true,
    false,
  ]);
  // Something is left, so nobody may leave or delete without a word.
  expect(await person.flush()).toBe(false);
  expect(sent).toEqual([['change', 'a', { note: 'Hello' }]]);
  expect(person.draft.birthday).toBe('4 m');
  person.edit({ birthday: '1990-05-04' });
  expect(await person.flush()).toBe(true);
  expect(kept.get('a')).toMatchObject({
    birthday: '1990-05-04',
    note: 'Hello',
  });
});

test('a new contact is added without the half birthday', async () => {
  const { kept, open } = mac();
  const person = open();
  person.edit({ name: 'Lan', birthday: '4 m' });
  expect(await person.flush()).toBe(false);
  expect(kept.get(person.id!)).toMatchObject({ name: 'Lan', birthday: null });
  expect([person.draft.birthday, person.isHeld]).toEqual(['4 m', true]);
});

test('a strange birthday from a file holds nothing back', async () => {
  const strange = { ...anna, birthday: '0001-01-01' };
  const { kept, open } = mac(strange);
  const person = open(strange);
  person.edit({ note: 'Hello' });
  expect([person.isHeld, person.canFinish]).toEqual([false, true]);
  expect(await person.flush()).toBe(true);
  expect(kept.get('a')).toMatchObject({
    birthday: '0001-01-01',
    note: 'Hello',
  });
});

test('a change from elsewhere comes in, and typed words stay', async () => {
  const { put, open } = mac(anna);
  const person = open(anna);
  person.edit({ address: 'Half typed' });
  // The answer to its own write brings along what it has not read.
  put('a', { company: 'Later', birthday: '--05-04', address: 'Other' });
  expect(await person.flush()).toBe(true);
  expect(person.draft).toMatchObject({
    company: 'Later',
    birthday: '--05-04',
    address: 'Half typed',
  });
  expect(person.birthdays).toBe(1);
  person.edit({ note: 'Mine' });
  person.look(put('a', { note: 'Theirs', company: 'Again' }));
  expect(person.draft).toMatchObject({ note: 'Mine', company: 'Again' });
  expect(person.isDone).toBe(false);
  // Older news changes nothing.
  person.look(anna);
  expect(person.draft.company).toBe('Again');
});

test('a lost answer adds nobody twice', async () => {
  const { kept, sent, fail, open } = mac();
  const person = open();
  fail.push('unknown');
  person.edit({ name: 'Lan' });
  expect(await person.flush()).toBe(false);
  expect(person.failure?.why).toBe('unknown');
  person.edit({ company: 'Typed later' });
  expect(await person.flush()).toBe(true);
  expect(sent.map(([name, id]) => [name, id])).toEqual([
    ['add', person.key],
    ['add', person.key],
    ['change', person.key],
  ]);
  expect(kept.size).toBe(1);
  expect(kept.get(person.key)).toMatchObject({
    name: 'Lan',
    company: 'Typed later',
  });
});

test('two lost answers: the screen never says saved over other words', async () => {
  const { kept, fail, open } = mac();
  const person = open();
  fail.push('lost', 'unknown');
  person.edit({ name: 'Lan', note: 'One' });
  expect(await person.flush()).toBe(false);
  person.edit({ note: 'Two' });
  expect(await person.flush()).toBe(false);
  // Back to what went out first, but the second is what was kept.
  person.edit({ note: 'One' });
  expect(await person.flush()).toBe(true);
  expect(kept.get(person.key)!.note).toBe('One');
});

test('a lost change is sent again, also when the old words are back', async () => {
  const { kept, fail, open } = mac({ ...anna, note: 'Old' });
  const person = open({ ...anna, note: 'Old' });
  fail.push('unknown');
  person.edit({ note: 'New' });
  expect(await person.flush()).toBe(false);
  expect(kept.get('a')!.note).toBe('New');
  person.edit({ note: 'Old' });
  expect([person.isDone, person.isWaiting]).toEqual([false, true]);
  person.look(kept.get('a')!);
  expect(person.draft.note).toBe('Old');
  expect(await person.flush()).toBe(true);
  expect(kept.get('a')!.note).toBe('Old');
});

test('a look that finds the lost change there ends the failure', async () => {
  const { kept, fail, open } = mac(anna);
  const person = open(anna);
  fail.push('unknown');
  person.edit({ note: 'New' });
  expect(await person.flush()).toBe(false);
  person.look(kept.get('a')!);
  expect([person.failure, person.isDone, person.draft.note]).toEqual([
    undefined,
    true,
    'New',
  ]);
  // Not when something else is still waiting.
  fail.push('disk-full');
  person.edit({ note: 'Newer' });
  expect(await person.flush()).toBe(false);
  person.look({ ...kept.get('a')!, company: 'Elsewhere', changed_at: 99 });
  expect([person.failure?.why, person.draft.note]).toEqual([
    'disk-full',
    'Newer',
  ]);
});

test('after a lost change is discarded, a look shows what is there', async () => {
  const { kept, fail, open } = mac(anna);
  const person = open(anna);
  fail.push('unknown');
  person.edit({ note: 'New' });
  expect(await person.flush()).toBe(false);
  await person.discard();
  person.look(kept.get('a')!);
  expect([person.draft.note, person.isDone]).toEqual(['New', true]);
});

test('a failure keeps the words until somebody tries again', async () => {
  const { kept, sent, fail, open } = mac(anna);
  const person = open(anna);
  fail.push('disk-full');
  person.edit({ note: 'Hello' });
  expect(await person.flush()).toBe(false);
  expect([person.failure?.why, person.draft.note, person.canFinish]).toEqual([
    'disk-full',
    'Hello',
    false,
  ]);
  // Leaving asks once more only when told to.
  expect(await person.flush()).toBe(false);
  expect(sent.length).toBe(1);
  expect(await person.flush(true)).toBe(true);
  expect(kept.get('a')!.note).toBe('Hello');
});

test('what a lock has refused goes out again, and a wrong phone number does not', async () => {
  const { kept, sent, fail, open } = mac(anna);
  const [person, somebody] = [open(anna), open()];
  person.edit({ note: 'Hello' });
  fail.push('failed');
  expect(await person.flush()).toBe(false);
  // Still locked.
  fail.push('failed');
  await person.again();
  expect([person.isDone, person.draft.note]).toEqual([false, 'Hello']);
  person.look(kept.get('a')!);
  await person.again();
  expect([person.isDone, person.failure, kept.get('a')!.note]).toEqual([
    true,
    undefined,
    'Hello',
  ]);

  // A new one whose answer got lost is there once, with the newest words.
  somebody.edit({ name: 'Bình' });
  fail.push('unknown');
  await somebody.flush();
  somebody.draft = { ...somebody.draft, note: 'Later' };
  await somebody.again();
  expect([kept.size, somebody.isDone, kept.get(somebody.id!)!.note]).toEqual([
    2,
    true,
    'Later',
  ]);

  person.edit({ phones: '1' });
  fail.push('not-allowed');
  await person.flush();
  const before = sent.length;
  await person.again();
  expect([sent.length, person.failure?.why]).toEqual([before, 'not-allowed']);
});

test('unlocked before the refusal has come: the words still go out by themselves', async () => {
  const { kept, sent, fail, open } = mac(anna);
  const person = open(anna);
  fail.push('failed');
  person.edit({ note: 'Hello' });
  const cutOff = person.flush();
  // It is on its way.
  await wait(5);
  expect(sent.length).toBe(1);
  await person.again();
  await cutOff;
  expect([sent.length, person.isDone, kept.get('a')!.note]).toEqual([
    2,
    true,
    'Hello',
  ]);
  // With nothing cut off, nothing goes out.
  await person.again();
  expect(sent.length).toBe(2);
});

test('discarding goes back to what is saved', async () => {
  const { kept, open } = mac(anna);
  const person = open(anna);
  person.edit({ name: '', birthday: '4 m' });
  expect([person.isWaiting, person.canFinish]).toEqual([false, false]);
  await person.discard();
  expect([person.draft.name, person.draft.birthday, person.isDone]).toEqual([
    'Anna Mẫu',
    null,
    true,
  ]);
  expect(kept.get('a')).toEqual(anna);
});

test('changed elsewhere, then unlocked: only the words typed here go out', async () => {
  const at = mac(anna);
  const person = at.open(anna);
  at.fail.push('failed');
  person.edit({ note: 'Typed here' });
  await person.flush();
  expect(person.failure?.why).toBe('failed');
  // Elsewhere both fields changed. This Mac has one text for a note, and the one typed here stays.
  person.look(at.put('a', { address: 'New address', note: 'Elsewhere' }));
  await person.again();
  expect(at.sent.at(-1)).toEqual(['change', 'a', { note: 'Typed here' }]);
  expect(at.sent.length).toBe(2);
  expect(at.kept.get('a')).toMatchObject({
    address: 'New address',
    note: 'Typed here',
  });
  expect(person.draft.address).toBe('New address');
  expect(person.isDone).toBe(true);
});
