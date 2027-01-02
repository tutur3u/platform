import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Change, Row, Saved } from '../src/shared/places/contract.ts';
import { checkApp } from '../src/main/places/app.ts';
import {
  ANNA,
  aPlace,
  BEN,
  type Example,
  SCHOOL,
  TEAM,
} from './places-help.ts';

/** The address of a route, for any of the values that it takes. */
const patternOf = (path: string) =>
  new RegExp(
    `^(?:/calendar|/finance|/forms|/tasks)?${path
      .replace(':workspace', TEAM)
      .replace(/:\w+/g, '[^/?]+')}(?:\\?.*)?$`
  );

/**
 * What holds for each app in a workspace, whatever it shows. Every adapter
 * passes these with a made-up website of its own.
 */
export function placeRules(example: Example): void {
  const { app, kind, id, lists } = example;
  const rule = (name: string, run: () => Promise<void>) =>
    test(`${app.app} in a workspace: ${name}`, run);
  const setUp = async () => {
    const site = example.site();
    const all = aPlace(app, site);
    const place = await all.word();
    const read = async (one = id): Promise<Row> => {
      const answer = await all.online.read(app.app, place, kind, one);
      assert.equal(answer.is, 'here');
      return (answer as { value: Row }).value;
    };
    const save = (change: Change, at = place): Promise<Saved> =>
      all.online.save(app.app, at, change, () => all.state.isCurrent);
    return { ...all, site, place, read, save };
  };
  type SetUp = Awaited<ReturnType<typeof setUp>>;
  /** Each change that this app can do, for the entry as it is now. */
  const changes = async ({ read }: SetUp): Promise<Change[]> => {
    const { seen } = await read();
    const own = app.kinds[kind];
    const { add, change } = example;
    return [
      ...(add ? [{ do: 'add' as const, kind, fields: add }] : []),
      ...(change
        ? [{ do: 'change' as const, kind, id, fields: change, seen }]
        : []),
      ...(own?.remove ? [{ do: 'remove' as const, kind, id, seen }] : []),
    ];
  };
  /** The same for each of them, with a new website each time. */
  const each = async (
    run: (set: SetUp, change: Change) => Promise<void>
  ): Promise<void> => {
    const { length } = await changes(await setUp());
    for (let index = 0; index < length; index++) {
      const set = await setUp();
      const change = (await changes(set))[index];
      set.sent.length = 0;
      if (change) await run(set, change);
    }
  };

  rule('it has a list of routes, and asks for nothing else', async () => {
    checkApp(app);
    const { online, place, read, sent } = await setUp();
    for (const [name, given] of lists) {
      const answer = await online.list(app.app, place, name, given);
      assert.equal(answer.is, 'here', name);
      // No page learns who asks, or for which workspace.
      const said = JSON.stringify(answer);
      for (const secret of [ANNA, TEAM, 'Bearer', '"inside"'])
        assert.ok(!said.includes(secret), secret);
    }
    await read();
    await each(async (set, change) => {
      await set.save(change);
      sent.push(...set.sent);
    });
    assert.ok(sent.length > 0);
    const routes = Object.values(app.routes);
    for (const { method, path, person } of sent) {
      const isKnown = routes.some(
        (one) => one.method === method && patternOf(one.path).test(path)
      );
      assert.ok(isKnown, `${method} ${path}`);
      assert.equal(person, ANNA);
    }
  });

  rule('a place that is not of this person is never asked', async () => {
    const { change, online, place, sent, save, word } = await setUp();
    sent.length = 0;
    for (const wrong of [TEAM, SCHOOL, 'mac', '', null, `${place}0`]) {
      const answer = await online.read(app.app, wrong, kind, id);
      assert.deepEqual(answer, { is: 'closed', why: 'no-access' });
    }
    const school = await word('School');
    change(BEN);
    for (const annas of [place, school]) {
      const answer = await online.read(app.app, annas, kind, id);
      assert.deepEqual(answer, { is: 'closed', why: 'no-access' });
      const saved = await save({ do: 'bringBack', kind, id }, annas);
      assert.equal(saved.is, 'not-saved');
    }
    assert.equal(sent.length, 0);
  });

  rule('one change is one request that writes', () =>
    each(async ({ save, writes, read }, change) => {
      const saved = await save(change);
      assert.equal(saved.is, 'saved', change.do);
      assert.equal(writes().length, 1);
      if (change.do !== 'change') return;
      const { fields } = await read();
      for (const [name, value] of Object.entries(change.fields))
        assert.equal(fields[name], value, name);
    })
  );

  rule('nothing is written over a newer version', () =>
    each(async ({ save, site, writes }, change) => {
      if (change.do === 'add') return;
      site.another(id);
      const saved = await save(change);
      assert.equal(saved.is, 'changed');
      assert.ok(saved.is === 'changed' && saved.now, 'the newer one is shown');
      assert.equal(writes().length, 0);
    })
  );

  rule('a lost answer is never sent again, and nobody guesses', async () => {
    await each(async ({ save, state, writes }, change) => {
      state.lost = 'before';
      assert.equal((await save(change)).is, 'unknown', change.do);
      assert.equal(writes().length, 1);
    });
    await each(async ({ save, state, writes }, change) => {
      state.lost = 'after';
      const { is } = await save(change);
      // To read it again settles it, except for something new.
      const canTell = change.do !== 'add' || !!app.kinds[kind]?.added;
      assert.equal(is, canTell ? 'saved' : 'unknown', change.do);
      assert.equal(writes().length, 1);
    });
    await each(async ({ save, state, writes }, change) => {
      state.said = { status: 500 };
      assert.equal((await save(change)).is, 'unknown', change.do);
      assert.equal(writes().length, 1);
    });
  });

  rule('what waited behind a lost answer is not sent', () =>
    each(async ({ save, state, writes }, change) => {
      state.lost = 'before';
      const [first, second] = await Promise.all([save(change), save(change)]);
      assert.equal(first.is, 'unknown');
      assert.deepEqual(second, { is: 'not-saved', why: 'busy' });
      assert.equal(writes().length, 1);
    })
  );

  rule('nobody gets an answer that was meant for somebody else', () =>
    each(async ({ change: signIn, save, state, sent, writes }, change) => {
      state.meanwhile = () => signIn(BEN);
      assert.deepEqual(await save(change), { is: 'unknown', now: null });
      assert.equal(writes().length, 1);
      assert.ok(sent.every(({ person }) => person === ANNA));
    })
  );

  rule('without a yes to all of it nothing is written', () =>
    each(async ({ save, state, writes }, change) => {
      const usual = { ...state };
      for (const [now, why] of [
        [{ isOffline: true }, 'offline'],
        [{ person: null }, 'sign-in'],
        [{ hasSignIn: false }, 'sign-in'],
        [{ maySave: false }, 'no-right'],
        [{ isCurrent: false }, 'failed'],
      ] as const) {
        Object.assign(state, usual, now);
        assert.deepEqual(await save(change), { is: 'not-saved', why });
      }
      assert.equal(writes().length, 0);
    })
  );

  rule('a no is told as a no', () =>
    each(async ({ online, place, save, state, writes }, change) => {
      state.said = { status: 403 };
      const saved = await save(change);
      assert.deepEqual(saved, { is: 'not-saved', why: 'no-right' });
      assert.deepEqual(await online.state(app.app, place), {
        ...{ is: 'read-only', why: 'no-right' },
      });
      assert.equal(writes().length, 1);
    })
  );

  rule('once the website says stop, nothing more is asked', () =>
    each(async ({ online, place, save, sent, state, writes }, change) => {
      state.said = { status: 403, value: { code: 'ABUSE_CHALLENGE_REQUIRED' } };
      const stopped = { is: 'not-saved', why: 'stopped' };
      assert.deepEqual(await save(change), stopped);
      const { length } = sent;
      state.said = null;
      assert.deepEqual(await save(change), stopped);
      assert.deepEqual(await online.read(app.app, place, kind, id), {
        ...{ is: 'closed', why: 'stopped' },
      });
      assert.equal(sent.length, length);
      online.tryAgain();
      assert.equal((await save(change)).is, 'saved');
      assert.equal(writes().length, 2);
    })
  );
}
