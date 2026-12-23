// The line about the person's organizations and the one about facts, in one request.
import { afterEach, expect, test } from 'bun:test';
import type { ErasePlan } from '../src/data/erase-types';
import { Facts } from '../src/facts/service';
import { dispatch } from '../src/server/router';
import { fakeStudio, MODEL, openWith } from './fake-lm-studio';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });

/** Invented organizations, each with a number of staff nobody decided and a few facts more. */
function workspace(count: number, goals = 'Open a second shop.') {
  const fake = fakeStudio({ loaded: 32_768 });
  const app = openWith(fake.fetcher, cleanup);
  const facts = new Facts(app.store);
  const ids = Array.from({ length: count }, (_, n) => {
    const { id } = app.mind.profiles.organizations.create({ name: `Fernlight ${n}`, goals: `${goals} Number ${n}.` });
    facts.add(id, { label: 'Staff', value: String(20 + n) });
    facts.add(id, { label: 'Staff', value: String(60 + n) });
    for (const label of ['Founded', 'Town', 'Landlord']) facts.add(id, { label, value: `${label} of ${n}, ${'as written down in the ledger '.repeat(4)}` });
    return id;
  });
  const ask = async (question: string) => {
    await app.generation.ask({ provider: 'lmstudio', model: MODEL, question, locale: 'en' });
    return fake.state.chats.at(-1)!.messages.at(-1).content as string;
  };
  return { app, ids, ask };
}

test('the number of all organizations and the facts nobody decided both stand right before the question', async () => {
  const { app, ids, ask } = workspace(3);
  const prompt = await ask('How many people work at my organizations?');
  const before = prompt.slice(prompt.indexOf('Counted by Lumen:'), prompt.indexOf('Question:')).trim().split('\n');
  expect(before).toHaveLength(3);
  expect(before[1]).toContain('Of the organizations above, the user belongs to 3: ');
  expect(before[2]).toStartWith('Several values, not settled: "Staff" of [1-3].');
  for (const n of [0, 1, 2]) for (const value of [20 + n, 60 + n]) expect(prompt).toContain(`{"fact":"Staff","value":"${value}","state":"not settled"`);

  // One that is deleted for good is gone from both lines, and so is its fact.
  const call = async <T>(method: string, path: string, body?: unknown) => await dispatch(app.routes, new Request(`http://localhost${path}`, {
    method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) })) as T;
  const { token } = await call<ErasePlan>('GET', `/api/records/${ids[1]}/erase`);
  await call('POST', `/api/records/${ids[1]}/erase`, { token, confirm: true });
  const after = await ask('How many people work at my organizations?');
  expect(after).toContain('the user belongs to 2: ');
  expect(after).toContain('"Staff" of [1-2].');
  expect(after).not.toMatch(/Fernlight 1|"value":"(?:21|61)"/);
});
