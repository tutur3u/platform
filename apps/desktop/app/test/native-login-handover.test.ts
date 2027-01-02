import assert from 'node:assert/strict';
import test from 'node:test';
import type { Cookie } from 'electron';
import { handOver } from '../src/main/native-login/handover.ts';

const NAME = 'sb-test-auth-token';
const valueOf = (person: string, session = 'one') => {
  const part = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  const claims = { sub: person, session_id: session, aal: 'aal2' };
  const access_token = `${part({})}.${part(claims)}.x`;
  return `base64-${part({ access_token })}`;
};
const cookie = (name: string, value: string): Cookie =>
  ({
    ...{ name, value, path: '/', domain: 'tuturuuu.com', hostOnly: true },
    ...{ httpOnly: false, secure: true, sameSite: 'lax' },
    expirationDate: 2_000_000_000,
  }) as Cookie;

/** A store with cookies. `fails`: the write with this number does not work. */
function store(first: Cookie[] = [], fails = 0) {
  const kept = new Map(first.map((one) => [one.name, one]));
  const set: Record<string, unknown>[] = [];
  let onSet = () => {};
  const cookies = {
    get: async () => [...kept.values()],
    async set(given: Record<string, unknown>) {
      set.push(given);
      if (set.length === fails) throw new Error('Not written');
      const name = String(given.name);
      kept.set(name, cookie(name, String(given.value)));
      onSet();
    },
    async remove(_address: string, name: string) {
      kept.delete(name);
    },
    async flushStore() {},
  };
  return {
    kept,
    set,
    during: (run: () => void) => void (onSet = run),
    session: { cookies } as never,
  };
}
const parts = (person: string) => {
  const value = valueOf(person);
  return [
    cookie(`${NAME}.0`, value.slice(0, 40)),
    cookie(`${NAME}.1`, value.slice(40)),
  ];
};
const going = () => new AbortController().signal;

test('a finished sign-in moves whole, and only the sign-in', async () => {
  const from = store([...parts('anna'), cookie('other', 'stays')]);
  const to = store([cookie('kept', 'here')]);
  assert.equal(await handOver(from.session, to.session, going()), true);
  assert.deepEqual([...from.kept.keys()], ['other']);
  assert.deepEqual([...to.kept.keys()], ['kept', `${NAME}.0`, `${NAME}.1`]);
  const [first] = to.set;
  assert.equal(first?.url, 'https://tuturuuu.com/');
  assert.equal(first?.secure, true);
  assert.equal(first?.expirationDate, 2_000_000_000);
  assert.equal('domain' in (first ?? {}), false);
});

test('it never replaces somebody, not even one it cannot read', async () => {
  for (const before of [parts('ben'), [cookie(NAME, 'broken')]]) {
    const from = store(parts('anna'));
    const to = store(before);
    assert.equal(await handOver(from.session, to.session, going()), false);
    assert.deepEqual([...to.kept.values()], before);
    assert.equal(to.set.length, 0);
    assert.equal(from.kept.size, 2);
  }
});

test('without a readable sign-in nothing moves', async () => {
  for (const before of [[], [cookie(NAME, 'broken')]]) {
    const to = store();
    const from = store(before);
    assert.equal(await handOver(from.session, to.session, going()), false);
    assert.equal(to.set.length, 0);
  }
});

test('half a sign-in is taken out again', async () => {
  const from = store(parts('anna'));
  const to = store([cookie('kept', 'here')], 2);
  assert.equal(await handOver(from.session, to.session, going()), false);
  assert.deepEqual([...to.kept.keys()], ['kept']);
  assert.equal(from.kept.size, 2);
});

test('another account in between leaves nothing behind', async () => {
  const stop = new AbortController();
  const from = store(parts('anna'));
  const to = store();
  to.during(() => stop.abort());
  assert.equal(await handOver(from.session, to.session, stop.signal), false);
  assert.equal(to.kept.size, 0);
  assert.equal(from.kept.size, 2);
});
