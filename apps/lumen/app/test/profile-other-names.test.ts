// "Other names" can be written as links or as a list. Either way they are names an organization goes by.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import { organizationLens } from '../src/profile/lens';
import { namesOf } from '../src/profile/organizations';
import type { Found } from '../src/profile/types';
import { dispatch } from '../src/server/router';
import { memoryKeychain, temporaryHome } from './helpers';

let data: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;
beforeEach(() => { data = temporaryHome(); app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:' }); });
afterEach(() => { app.close(); data.cleanup(); });
const call = <T>(method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost/api/profile/organizations${path}`, {
  method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
})) as Promise<T>;

test('are read by their words, one on each line or apart by a semicolon, and never lost', () => {
  const names = (other_names: string) => namesOf({ name: 'Quỹ Cánh Diều', other_names }).slice(1);
  expect(names('[[Kite Trust]]\n- Kite Fund\n* [[Kite Foundation|The Kites]]; Kite-Trust')).toEqual(['Kite Trust', 'Kite Fund', 'The Kites', 'Kite-Trust']);
  // Signs inside a name are part of it, and one that is only signs stays as it is.
  expect(names('Kite_Trust_2\n3 * 4 Studio\n<Kite>')).toEqual(['Kite_Trust_2', '3 * 4 Studio', '<Kite>']);
  expect(names('- Quỹ Cánh Diều\n\n[[quỹ cánh diều]]')).toEqual([]);
});

describe.each(['Kite Trust', '[[Kite Trust]]', '- Kite Trust'])('an other name written as %s', (written) => {
  const world = () => {
    const { organizations } = app.mind.profiles;
    const studio = organizations.create({ name: 'Fernlight Studio' });
    const trust = organizations.create({ name: 'Quỹ Cánh Diều', other_names: written });
    const plans = app.store.createCollection({ name: 'Plans', fields: [{ key: 'title', label: 'Title', type: 'text' }, { key: 'client', label: 'Client', type: 'text' }] }).id;
    const [kite, lamp] = app.store.createRecords(plans, [{ title: 'Hill visit', client: 'Kite Trust' }, { title: 'Lamp', client: 'Fernlight Studio' }], 'user');
    return { studio, trust, kite: kite!, lamp: lamp! };
  };

  test('leaves out the records of the others in chat, and its own when another one is asked about', () => {
    const { kite, lamp } = world();
    const asked = organizationLens(app.store, 'What is new at Kite Trust?');
    expect([asked.out(lamp), asked.out(kite)]).toEqual([true, false]);
    const other = organizationLens(app.store, 'What is new at Fernlight Studio?');
    expect([other.out(kite), other.out(lamp)]).toEqual([true, false]);
    expect(other.label(kite)).toBe(' (about "Quỹ Cánh Diều")');
  });

  test('is not offered as a found name, and is taken off again whichever way it is written', async () => {
    const { trust } = world();
    app.store.createRecords('default-contacts', [{ name: 'Ana Reyes', organisation: 'Kite Trust' }, { name: 'Cy Marsh', organisation: 'Kite Trust' }], 'user');
    expect((await call<Found>('GET', '/find')).candidates).toEqual([]);
    await call('POST', '/answer', { name: 'Kite Trust', answer: 'apart', id: trust.id });
    expect(app.store.getRecord(trust.id).data.other_names).toBeNull();
    expect((await call<Found>('GET', '/find')).candidates.map(({ name }) => name)).toEqual(['Kite Trust']);
  });
});
