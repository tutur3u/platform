import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { OwnChoices } from '../src/main/choices/own.ts';
import { readKnown } from '../src/main/choices/stored.ts';
import { choicesTable } from '../src/main/choices/table.ts';
import { KnownAnswer } from '../src/main/known-answer.ts';
import type { Page } from '../src/main/pages/bridge.ts';
import {
  APP_CHOICES,
  choicesOf,
  USUAL_LOCAL,
} from '../src/shared/choices/calls.ts';

const CONFIGS = 'https://tuturuuu.com/api/v1/users/me/configs/';
const LINK = 'USERS_DATABASE_DEFAULT_LINK_STATUS';
const GROUPS = 'USERS_DATABASE_DEFAULT_GROUP_MEMBERSHIP';
const ATTENTION = 'USER_FEEDBACK_REQUIRE_ATTENTION_COLOR';
const page: Page = { project: null, isCurrent: () => true };

/** What the website writes for each value, in the order of the page. */
const WEBSITE: Record<string, readonly string[]> = {
  [LINK]: ['all', 'linked', 'virtual'],
  [GROUPS]: ['all', 'at-least-one', 'exactly-one', 'none'],
  [ATTENTION]: [
    ...['RED', 'ORANGE', 'YELLOW', 'GREEN', 'BLUE'],
    ...['PURPLE', 'PINK', 'INDIGO', 'CYAN', 'GRAY'],
  ],
};

function anAccount(t: TestContext) {
  const folder = mkdtempSync(join(tmpdir(), 'choices-'));
  t.after(() => rmSync(folder, { recursive: true }));
  const kept: Record<string, string | null> = {};
  const now = { person: 'anna' as string | null, clock: 0, fails: false };
  const table = choicesTable({
    webFor: () => ({
      async fetch(url, init = {}) {
        const name = String(url).replace(CONFIGS, '');
        if (now.fails || !(name in WEBSITE))
          return new Response('', { status: 500 });
        if (init.method === 'PUT')
          kept[name] = JSON.parse(String(init.body)).value;
        return Response.json({ value: kept[name] ?? null });
      },
    }),
    person: async () =>
      now.person ? { person: now.person, session: '1' } : null,
    known: new KnownAnswer(join(folder, 'choices.json'), readKnown),
    own: new OwnChoices(join(folder, 'preferences.json')),
    changed() {},
    language: 'en',
    isOffline: () => false,
    isHere: () => false,
    // Each call is a minute later, so the limit for a script never counts here.
    clock: () => (now.clock += 60_001),
  });
  const call = async (name: string, value: unknown = {}) =>
    table.run(`choices.${name}`, value, () => true, page);
  const load = async () => {
    const answer = await call('load', { app: 'contacts' });
    assert.ok(answer.ok);
    return answer.value;
  };
  return { call, kept, load, now };
}

test('without a stored choice Contacts begins as on the website', async (t) => {
  const { load } = anAccount(t);
  assert.deepEqual(await load(), {
    known: {
      'contacts.link': 'everybody',
      'contacts.groups': 'any-groups',
      'contacts.attention': 'orange',
    },
    failed: [],
  });
});

test('every value is stored as the website writes it, and read back', async (t) => {
  const { call, kept, load } = anAccount(t);
  await load();
  const names = [LINK, GROUPS, ATTENTION];
  assert.equal(choicesOf('contacts').length, names.length);
  for (const [at, choice] of choicesOf('contacts').entries()) {
    const name = names[at] ?? '';
    const stored: unknown[] = [];
    for (const value of APP_CHOICES[choice]) {
      assert.equal((await call('set', { choice, value })).ok, true);
      stored.push(kept[name]);
      const { known } = (await load()) as { known: Record<string, string> };
      assert.equal(known[choice], value);
    }
    assert.deepEqual(stored, WEBSITE[name]);
  }
});

test('a value of another choice is refused, and a failure is not a success', async (t) => {
  const { call, kept, load, now } = anAccount(t);
  await load();
  const wrong = { choice: 'contacts.link', value: 'one-group' };
  assert.deepEqual(await call('set', wrong), { ok: false, why: 'not-allowed' });
  now.fails = true;
  await assert.rejects(
    call('set', { choice: 'contacts.link', value: 'linked' })
  );
  assert.deepEqual(kept, {});
  const state = await call('state');
  assert.ok(state.ok);
  const { known } = state.value as { known: Record<string, string> };
  assert.equal(known['contacts.link'], 'everybody');
});

test('nobody signed in reaches no account', async (t) => {
  const { call, now } = anAccount(t);
  now.person = null;
  const answer = await call('load', { app: 'contacts' });
  assert.deepEqual(answer, { ok: false, why: 'not-allowed' });
  assert.deepEqual(await call('state'), {
    ok: true,
    value: { signedIn: false, known: null, here: USUAL_LOCAL },
  });
});
