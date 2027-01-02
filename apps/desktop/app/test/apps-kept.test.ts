import assert from 'node:assert/strict';
import test from 'node:test';
import { type AppsWindow, openAppIn } from '../src/main/apps/calls.ts';
import { APP_IDS, type AppId, TRIED_OFFLINE } from '../src/shared/apps/list.ts';
import { type KeptFacts, keptLines, keptOf } from '../src/shared/apps/kept.ts';

const PAGES: readonly AppId[] = [
  ...(['tasks', 'notes', 'chat', 'contacts', 'tools'] as const),
];
const facts = (more: Partial<KeptFacts> = {}): KeptFacts => ({
  ...{ signedIn: true, hasLumen: true, hasEngine: true, own: PAGES },
  ...more,
});
/** Each place in one line: its label, and what is said there. */
const says = (app: AppId, more?: Partial<KeptFacts>) =>
  keptOf(app, facts(more))?.places.map((place) =>
    [place.label, ...place.says].join(' ')
  ) ?? null;

/** What a click on the app in the bar really does. */
function opens(app: AppId, { signedIn, own }: KeptFacts, isHere: boolean) {
  const done: string[] = [];
  openAppIn(
    {
      isSignedIn: () => signedIn,
      isHere: () => isHere,
      own: () => own,
      isOffline: () => false,
      workspace: () => null,
      showApps: () => done.push('apps'),
      showHere: () => done.push('mac'),
      openWeb: () => done.push('internet'),
      askToSignIn: () => done.push('internet'),
    } as unknown as AppsWindow,
    app
  );
  return done.join();
}

test('with an account, each label is where the app really opens', () => {
  const withPlanner: readonly AppId[] = [...PAGES, 'calendar'];
  for (const own of [[], PAGES, withPlanner]) {
    // This app has Lumen’s engine and no page of it.
    const now = facts({ own, hasLumen: false });
    const lines = keptLines(now);
    const missing = own.length ? 4 : 5;
    assert.equal(lines.length, APP_IDS.length - missing);
    assert.equal(keptOf('habits', now), null);
    assert.equal(keptOf('track', now), null);
    for (const { app, places } of lines) {
      if (app === 'git') {
        assert.equal(opens(app, now, false), 'apps');
        continue;
      }
      // With the account chosen in the sidebar, and then with this Mac.
      const real = [opens(app, now, false), opens(app, now, true)];
      assert.deepEqual(
        places.map(({ label }) => label),
        [...new Set(real)],
        app
      );
    }
  }
});

test('with an account, what is in both places says so', () => {
  const both = ['internet account', 'mac here'];
  for (const app of ['calendar', 'notes', 'contacts'] as const)
    assert.deepEqual(says(app), both, app);
  // Its page here is the only one, and leads on to the website.
  assert.deepEqual(says('tasks'), ['mac here']);
  assert.equal(says('tasks', { own: [] }), null);
  // Without a page here, an app is only in the account.
  assert.deepEqual(says('notes', { own: [] }), ['internet account']);
  assert.deepEqual(says('mail'), ['internet account']);
});

test('a page that only shows something from online saves nothing here', () => {
  const own = [...PAGES, 'worlds'] as const;
  // Its page here is the only one, with an account or without.
  assert.deepEqual(says('worlds', { own }), ['internet shows']);
  assert.deepEqual(says('worlds', { own, signedIn: false }), [
    'internet shows',
  ]);
  assert.deepEqual(says('worlds'), ['internet account']);
});

test('Habits and Vision Board stay local with an account or without one and require their own page', () => {
  for (const app of ['habits', 'vision'] as const)
    for (const signedIn of [true, false]) {
      const here = facts({ signedIn, own: [app] });
      assert.deepEqual(says(app, here), ['mac here']);
      assert.equal(opens(app, here, false), 'mac');
      assert.equal(opens(app, here, true), 'mac');
      assert.equal(says(app, { signedIn, own: [] }), null);
    }
});

test('without an account, the pages of this Mac save here', () => {
  const lines = keptLines(facts({ signedIn: false }));
  assert.equal(lines.length, APP_IDS.length - 3);
  assert.deepEqual(
    lines
      .filter(({ places }) => places[0]?.label === 'mac')
      .map(({ app }) => app),
    ['tasks', 'calendar', 'notes', 'lumen', 'chat', 'contacts', 'tools']
  );
  // Those on this Mac stand first.
  assert.ok(lines.slice(7).every(({ places }) => places.length === 1));
  const out = { signedIn: false };
  assert.deepEqual(says('tasks', out), ['mac here']);
  assert.deepEqual(says('notes', out), ['mac here']);
  assert.deepEqual(says('mail', out), ['internet needsAccount']);
  assert.deepEqual(says('git', out), ['internet web']);
});

test('Lumen and Chat here say where questions go', () => {
  assert.deepEqual(says('lumen'), ['mac here questions']);
  const inLumen = 'mac inLumen questions';
  assert.deepEqual(says('chat'), ['internet account', inLumen]);
  const out = { signedIn: false };
  assert.deepEqual(says('chat', out), [inLumen]);
  // The engine alone is enough for Chat. Lumen itself needs its screens.
  const engine = { hasLumen: false };
  assert.equal(says('lumen', engine), null);
  assert.deepEqual(says('chat', engine), ['internet account', inLumen]);
  assert.deepEqual(says('chat', { ...out, ...engine }), [inLumen]);
  // Without the engine neither of them keeps anything here.
  const none = { hasLumen: false, hasEngine: false };
  assert.equal(says('lumen', none), null);
  assert.deepEqual(says('chat', none), ['internet account']);
  assert.deepEqual(says('chat', { ...out, ...none }), [
    'internet needsAccount',
  ]);
});

test('an app that has the engine alone loses no line but the one of Lumen', () => {
  for (const signedIn of [true, false, null])
    for (const app of APP_IDS) {
      const both = keptOf(app, facts({ signedIn }));
      const alone = keptOf(app, facts({ signedIn, hasLumen: false }));
      assert.deepEqual(alone, app === 'lumen' ? null : both, app);
    }
});

test('nothing is said to sync, or to open offline before it was tried', () => {
  for (const signedIn of [true, false, null])
    for (const { app, places } of keptLines(facts({ signedIn })))
      for (const { label, says: words } of places) {
        const isTried = label === 'mac' && TRIED_OFFLINE.includes(app);
        assert.notEqual(label, 'synced', app);
        assert.equal(words.includes('offline'), isTried, app);
      }
});

test('until the sign-in is known, only what does not depend on it is said', () => {
  assert.deepEqual(
    keptLines(facts({ signedIn: null })).map(({ app }) => app),
    ['tasks', 'lumen', 'tools']
  );
  assert.deepEqual(says('tools'), ['mac nothing']);
  assert.deepEqual(says('lms', { own: [...PAGES, 'lms'] }), ['mac nothing']);
});

test('what needs no account is on the website, with an account too', () => {
  for (const app of ['git', 'storefront'] as const)
    for (const signedIn of [true, false])
      assert.deepEqual(says(app, { signedIn }), ['internet web']);
  // Its page here only leads to the website, so nothing is said to be here.
  for (const signedIn of [true, false])
    assert.deepEqual(says('storefront', { signedIn, own: ['storefront'] }), [
      'internet web',
    ]);
});
