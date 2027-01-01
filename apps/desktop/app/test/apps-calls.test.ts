import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AppsRefused,
  type AppsWindow,
  createAppsCalls,
} from '../src/main/apps/calls.ts';
import { PinFile } from '../src/main/apps/pin-file.ts';
import { appsWindow } from '../src/main/apps/window.ts';
import type { Desk } from '../src/main/this-mac/desk.ts';
import { AFTER_A_CLICK } from '../src/shared/apps/calls.ts';
import { groupsOf } from '../src/shared/apps/groups.ts';
import {
  type AppId,
  APP_IDS,
  needsOf,
  PART_IDS,
} from '../src/shared/apps/list.ts';
import { NO_SHOPS, typedShop } from '../src/shared/apps/shop.ts';

/** A window that writes down what it was asked to do. */
function pretend(
  signedIn: boolean | null,
  workspace: string | null = null,
  offline = false,
  own: readonly AppId[] = ['tasks'],
  isHere = () => signedIn === false
) {
  const did: string[] = [];
  const note = (what: string) => (value: string | null) => {
    did.push(`${what} ${value}`);
  };
  const window: AppsWindow = {
    isSignedIn: () => signedIn,
    isHere,
    appInFront: () => 'tasks',
    hasOwn: () => true,
    own: () => own,
    kept: () => own,
    isOffline: () => offline,
    workspace: () => workspace,
    showApps: () => did.push('apps'),
    showHere: note('here'),
    openWeb: note('web'),
    openShop: note('shop'),
    askToSignIn: note('ask'),
    signIn: note('sign-in'),
  };
  // Never written: its folder does not exist.
  const pins = new PinFile('/no/such/folder/bar.json');
  return { did, call: createAppsCalls(window, pins) };
}

test('signed out, every app opens here, on the web, or asks to sign in', () => {
  const { did, call } = pretend(false);
  for (const app of APP_IDS) {
    did.length = 0;
    if (app === 'git') {
      call('open', { app });
      assert.deepEqual(did, ['apps']);
      assert.throws(() => call('pin', { app, on: true }), AppsRefused);
      continue;
    }
    if (['lumen', 'habits', 'vision', 'track'].includes(app)) {
      assert.throws(() => call('open', { app }), AppsRefused);
      assert.deepEqual(did, []);
      continue;
    }
    call('open', { app });
    const [first = ''] = did;
    assert.equal(did.length, 1, app);
    const start = { mac: 'here ', web: 'web ', account: 'ask ' }[needsOf(app)];
    assert.ok(first.startsWith(start), `${app}: ${first}`);
  }
});

test('with an account, apps open in the open workspace', () => {
  const { did, call } = pretend(true, 'w1');
  for (const app of ['tasks', 'chat', 'tools']) call('open', { app });
  assert.throws(() => call('open', { app: 'lumen' }), AppsRefused);
  assert.deepEqual(did, [
    // The page here leads on to the website.
    'here tasks',
    'web https://tuturuuu.com/chat/w1?source=sidebar-apps',
    'web https://tuturuuu.com/tools?source=sidebar-apps',
  ]);
});

test('a part of another app opens its page, and only with an account', () => {
  const out = pretend(false);
  for (const app of PART_IDS) {
    if (['research', 'mira', 'rewise'].includes(app))
      assert.throws(() => out.call('open', { app }), AppsRefused);
    else out.call('open', { app });
  }
  out.call('signIn', { app: 'nova' });
  // Mira here needs no account, so nobody is sent to the website for one.
  assert.throws(() => out.call('signIn', { app: 'mira' }), AppsRefused);
  assert.deepEqual(out.did, [
    'ask nova',
    'ask wiki',
    'ask parley',
    'ask hive',
    'ask mind',
    'ask lettin',
    'sign-in https://tuturuuu.com/nova?source=sidebar-apps',
  ]);
  const signedIn = pretend(true, 'w1');
  for (const app of PART_IDS) {
    if (['research', 'mira', 'rewise'].includes(app))
      assert.throws(() => signedIn.call('open', { app }), AppsRefused);
    else signedIn.call('open', { app });
  }
  assert.deepEqual(signedIn.did, [
    'web https://tuturuuu.com/nova?source=sidebar-apps',
    'web https://tuturuuu.com/wiki/w1?source=sidebar-apps',
    'web https://tuturuuu.com/parley?source=sidebar-apps',
    'web https://tuturuuu.com/worlds?source=sidebar-apps',
    'web https://tuturuuu.com/worlds?source=sidebar-apps',
    'web https://tuturuuu.com/lettin/w1?source=sidebar-apps',
  ]);
});

test('Habits and Vision Board have no web fallback even in a build missing their page', () => {
  for (const app of ['habits', 'vision'] as const)
    for (const signedIn of [true, false]) {
      const local = pretend(signedIn, 'w1', true, [app]);
      local.call('open', { app });
      assert.deepEqual(local.did, [`here ${app}`]);
      const missing = pretend(signedIn);
      assert.throws(() => missing.call('open', { app }), AppsRefused);
      assert.deepEqual(missing.did, []);
    }
});

test('in offline mode nothing leaves this Mac', () => {
  const out = pretend(false, null, true);
  for (const app of [...APP_IDS, ...PART_IDS])
    if (app === 'tasks' || app === 'calendar') out.call('open', { app });
    else assert.throws(() => out.call('open', { app }), AppsRefused, app);
  assert.deepEqual(out.did, ['here tasks', 'here calendar']);
  assert.throws(() => out.call('signIn', { app: null }), AppsRefused);
  const signedIn = pretend(true, 'w1', true);
  for (const app of ['calendar', 'git'])
    assert.throws(() => signedIn.call('open', { app }), AppsRefused, app);
  assert.deepEqual(signedIn.did, []);
  signedIn.call('open', { app: 'tasks' });
  assert.deepEqual(signedIn.did, ['here tasks']);
});

test('an own page opens here for everyone, also offline', () => {
  for (const signedIn of [true, false])
    for (const offline of [true, false]) {
      const { did, call } = pretend(signedIn, 'w1', offline, ['tools', 'chat']);
      assert.deepEqual(call('state', {})?.own, ['tools', 'chat']);
      call('openHere', { app: 'tools' });
      call('openHere', { app: 'chat' });
      assert.deepEqual(did, ['here tools', 'here chat']);
      for (const app of ['forms', 'tasks', 'lumen', 'mira', 'evil', null])
        assert.throws(() => call('openHere', { app }), AppsRefused, `${app}`);
      assert.equal(did.length, 2);
    }
  const none = pretend(true, 'w1');
  assert.throws(() => none.call('openHere', { app: 'tools' }), AppsRefused);
  // The website's app still opens as before.
  const { did, call } = pretend(true, 'w1', false, ['chat']);
  call('open', { app: 'chat' });
  assert.deepEqual(did, [
    'web https://tuturuuu.com/chat/w1?source=sidebar-apps',
  ]);
  const early = pretend(null, null, false, ['tools']);
  assert.throws(() => early.call('openHere', { app: 'tools' }), AppsRefused);
  assert.ok(AFTER_A_CLICK.includes('openHere'));
});

test('the window lends the pages that are built, and opens them', () => {
  const went: string[] = [];
  const lent = appsWindow({
    isSignedIn: () => true,
    isHere: () => false,
    marked: () => null,
    desk: { holds: (_: string) => false } as Desk,
    workspace: () => 'w1',
    openApp: (app) => went.push(`app ${app}`),
    hasPage: (app) => app === 'tools' || app === 'chat',
    openWeb: (address) => went.push(`web ${address}`),
    openPage: (place) => went.push(`page ${place}`),
    signIn() {},
  });
  assert.deepEqual(lent.own(), ['chat', 'tools']);
  const call = createAppsCalls(lent, new PinFile('/no/such/folder/bar.json'));
  call('openHere', { app: 'tools' });
  assert.throws(() => call('openHere', { app: 'forms' }), AppsRefused);
  assert.deepEqual(went, ['page /tools']);
});

test('with an account, the planner of this Mac lends its events', () => {
  const went: string[] = [];
  const lend = (signedIn: boolean | null, ...held: string[]) =>
    appsWindow({
      isSignedIn: () => signedIn,
      isHere: () => signedIn === false,
      marked: () => null,
      desk: {
        holds: (screen: string) => held.includes(screen),
        show: (screen: string) => went.push(`screen ${screen}`),
      } as unknown as Desk,
      workspace: () => 'w1',
      openApp: (app) => went.push(`app ${app}`),
      hasPage: () => false,
      openWeb: (address) => went.push(`web ${address}`),
      openPage: (place) => went.push(`page ${place}`),
      signIn() {},
    });
  const pins = new PinFile('/no/such/folder/bar.json');
  // Tasks has a page of its own, so the planner lends none.
  assert.deepEqual(lend(true, 'tasks', 'calendar').own(), ['calendar']);
  const calls = createAppsCalls(lend(true, 'calendar'), pins);
  calls('openHere', { app: 'calendar' });
  assert.deepEqual(went, ['app mac', 'screen calendar']);
  // Nothing is there, or it is not known who is there.
  for (const lent of [
    ...[lend(true), lend(null, 'calendar'), lend(false, 'calendar')],
  ]) {
    assert.deepEqual(lent.own(), []);
    const call = createAppsCalls(lent, pins);
    assert.throws(() => call('openHere', { app: 'calendar' }), AppsRefused);
  }
  assert.equal(went.length, 2);
});

test('Lumen and team Chat each stand once, where the bar opens them', () => {
  const own: readonly AppId[] = ['tasks', 'tools', 'lumen'];
  const here = (signedIn: boolean, mine: readonly AppId[]) =>
    APP_IDS.filter((app) =>
      groupsOf(app, { signedIn, own: mine }).includes('mac')
    );
  assert.deepEqual(here(true, []), []);
  assert.deepEqual(here(true, own), ['tasks', 'lumen', 'tools']);
  assert.deepEqual(here(false, []), ['calendar']);
  const inAccount = { signedIn: true, own };
  assert.deepEqual(groupsOf('chat', inAccount), ['account']);
  assert.deepEqual(groupsOf('calendar', inAccount), ['account']);
  for (const offline of [true, false])
    assert.deepEqual(groupsOf('tasks', { ...inAccount, offline }), ['mac']);
  assert.deepEqual(groupsOf('mira', inAccount), ['account']);
  const out = { signedIn: false, own };
  assert.deepEqual(groupsOf('tasks', out), ['mac']);
  assert.deepEqual(groupsOf('chat', out), ['account']);
  // A page that does what the website's does, or leads there, is the only one.
  const pages: readonly AppId[] = ['notes', 'storefront', 'worlds'];
  for (const [app, there] of [
    ['notes', ['account']],
    ['storefront', ['mac']],
    ['worlds', ['mac']],
  ] as const) {
    assert.deepEqual(groupsOf(app, { signedIn: true, own: pages }), there);
    const signedOut = groupsOf(app, { signedIn: false, own: pages });
    assert.equal(signedOut[0], 'mac', app);
    assert.equal(signedOut.length, there.length, app);
  }
});

test('Tools stands there once, and its page here is the one that opens', () => {
  for (const signedIn of [true, false]) {
    assert.deepEqual(groupsOf('tools', { signedIn, own: ['tools'] }), ['mac']);
    for (const offline of [true, false]) {
      const { did, call } = pretend(signedIn, 'w1', offline, ['tools', 'chat']);
      call('open', { app: 'tools' });
      assert.deepEqual(did, ['here tools']);
    }
  }
  // Without that page it is the website's.
  assert.deepEqual(groupsOf('tools', { signedIn: true, own: [] }), ['account']);
  assert.deepEqual(groupsOf('tools', { signedIn: false, own: [] }), ['web']);
});

test('LMS opens its own page here, and Learn and Teach open inside the app', () => {
  for (const signedIn of [true, false]) {
    assert.deepEqual(groupsOf('lms', { signedIn, own: ['lms'] }), ['mac']);
    for (const offline of [true, false]) {
      const { did, call } = pretend(signedIn, 'w1', offline, ['lms']);
      call('open', { app: 'lms' });
      assert.deepEqual(did, ['here lms']);
    }
  }
  const signedIn = pretend(true, 'w1', false, ['lms']);
  signedIn.call('open', { app: 'learn' });
  signedIn.call('open', { app: 'teach' });
  assert.deepEqual(signedIn.did, [
    'web https://tuturuuu.com/learn/w1?source=sidebar-apps',
    'web https://tuturuuu.com/teach/w1?source=sidebar-apps',
  ]);
  const signedOut = pretend(false, null, false, ['lms']);
  signedOut.call('open', { app: 'learn' });
  signedOut.call('open', { app: 'teach' });
  assert.deepEqual(signedOut.did, ['ask learn', 'ask teach']);
});

test('before the sign-in is known, no app opens', () => {
  const { did, call } = pretend(null);
  for (const app of [...APP_IDS, ...PART_IDS])
    assert.throws(() => call('open', { app }), AppsRefused, app);
  assert.deepEqual(did, []);
  // Nor does the page believe either, or change the bar of either side.
  const { signedIn, pins } = call('state', {}) ?? {};
  assert.deepEqual([signedIn, pins], [null, []]);
  assert.throws(() => call('pin', { app: 'chat', on: true }), AppsRefused);
  assert.throws(() => call('move', { app: 'tasks', place: 1 }), AppsRefused);
  assert.throws(() => call('signIn', { app: 'chat' }), AppsRefused);
});

test('the sign-in goes on to the app that asked for it', () => {
  const { did, call } = pretend(false);
  call('signIn', { app: 'chat' });
  call('signIn', { app: null });
  assert.deepEqual(did, [
    'sign-in https://tuturuuu.com/chat/personal?source=sidebar-apps',
    'sign-in null',
  ]);
  for (const app of ['tasks', 'lumen', 'research', 'tools'])
    assert.throws(() => call('signIn', { app }), AppsRefused, app);
  const signedIn = pretend(true);
  assert.throws(() => signedIn.call('signIn', { app: 'chat' }), AppsRefused);
});

test('the state and the bar belong to the side the person is on', () => {
  const { call } = pretend(false);
  call('pin', { app: 'chat', on: true });
  call('move', { app: 'chat', place: 0 });
  assert.deepEqual(call('state', {}), {
    signedIn: false,
    here: false,
    pins: ['chat', 'tasks', 'calendar'],
    open: 'tasks',
    hasOwn: true,
    own: ['tasks'],
    kept: ['tasks'],
    offline: false,
  });
  call('pin', { app: 'tasks', on: false });
  assert.deepEqual(call('state', {})?.pins, ['chat', 'calendar']);
});

test('with this Mac chosen, somebody signed in changes what they see there', () => {
  let here = true;
  const { call } = pretend(true, null, false, ['tasks'], () => here);
  call('pin', { app: 'tasks', on: false });
  assert.deepEqual(call('state', {})?.pins, ['calendar']);
  here = false;
  assert.deepEqual(call('state', {})?.pins, ['tasks', 'calendar']);
});

test('with this Mac chosen, what is here opens here and not in the account', () => {
  let here = true;
  const own: readonly AppId[] = ['tasks', 'contacts'];
  const { did, call } = pretend(true, 'w1', false, own, () => here);
  const both = () => {
    did.length = 0;
    for (const app of ['tasks', 'calendar', 'contacts', 'drive'])
      call('open', { app });
    return did;
  };
  assert.deepEqual(both(), [
    'here tasks',
    'here calendar',
    'here contacts',
    // It is only on the website, and the sidebar then shows the account.
    'web https://tuturuuu.com/drive/w1?source=sidebar-apps',
  ]);
  // The page says the same before anybody presses.
  assert.equal(call('state', {})?.here, true);
  const chosen = { signedIn: true, here: true, own };
  for (const app of ['tasks', 'calendar', 'contacts'] as const)
    assert.deepEqual(groupsOf(app, chosen), ['mac'], app);
  assert.deepEqual(groupsOf('drive', chosen), ['account']);
  here = false;
  assert.equal(call('state', {})?.here, false);
  const [tasks, ...others] = both();
  assert.equal(tasks, 'here tasks');
  assert.ok(others.every((what) => what.startsWith('web ')));
});

test('a page cannot make the app write without end', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 10_000 });
  const { call } = pretend(false);
  const many = () => {
    let taken = 0;
    for (let at = 0; at < 100; at += 1)
      try {
        call('pin', { app: 'chat', on: at % 2 === 0 });
        taken += 1;
      } catch (error) {
        assert.ok(error instanceof AppsRefused);
      }
    return taken;
  };
  assert.equal(many(), 40);
  assert.equal(many(), 0);
  t.mock.timers.tick(1_000);
  assert.equal(many(), 40);
});

test('anything a page should not send is refused, and does nothing', () => {
  const { did, call } = pretend(false);
  const before = call('state', {});
  const bad: [unknown, unknown][] = [
    ['quit', {}],
    ['toString', {}],
    ['__proto__', {}],
    [undefined, {}],
    [['open'], { app: 'chat' }],
    ['state', { more: 1 }],
    // The app has no way to the website's own list of apps.
    ['more', {}],
    ['state', null],
    ['open', {}],
    ['open', ['chat']],
    ['open', { app: 'https://tuturuuu.com/chat' }],
    ['open', { app: 'https://example.com' }],
    ['open', { app: '../login' }],
    ['open', { app: 'constructor' }],
    ['open', { app: 'chat', url: 'https://example.com' }],
    ['signIn', { app: 'evil' }],
    ['signIn', {}],
    ['open', { app: null }],
    ['openHere', { app: 'chat' }],
    ['openHere', {}],
    ['openHere', { app: 'tasks', url: 'https://example.com' }],
    ['pin', { app: 'chat', on: 'yes' }],
    ['pin', { app: 'chat' }],
    ['pin', { app: 'mira', on: true }],
    ['pin', { app: 'platform', on: true }],
    ['move', { app: 'tasks', place: -1 }],
    ['move', { app: 'tasks', place: 0.5 }],
    ['move', { app: 'tasks', place: '0' }],
    ['move', { app: 'tasks', place: Number.POSITIVE_INFINITY }],
  ];
  for (const [name, value] of bad)
    assert.throws(() => call(name, value), AppsRefused, JSON.stringify(value));
  assert.deepEqual(did, []);
  assert.deepEqual(call('state', {}), before);
});

const SHOP = 'https://tuturuuu.com/storefront/';

test('a shop is named, and the app makes its address', () => {
  for (const signedIn of [true, false]) {
    const { did, call } = pretend(signedIn, 'w1');
    const long = 'a'.repeat(100);
    const names = [
      'demo',
      'my-shop-2',
      '99',
      'a1',
      long,
      'orders-2',
      'english',
    ];
    for (const shop of names) assert.equal(call('openShop', { shop }), null);
    assert.deepEqual(
      did,
      names.map((shop) => `shop ${SHOP}${shop}`)
    );
  }
  assert.ok(AFTER_A_CLICK.includes('openShop'));
});

test('no shop has the name of a page of the website', () => {
  const words = [
    ...['api', 'en', 'login', 'logout'],
    ...['orders', 'store', 'verify-token', 'vi'],
  ];
  assert.deepEqual([...NO_SHOPS], words);
  const { did, call } = pretend(true, 'w1');
  for (const shop of words)
    assert.throws(() => call('openShop', { shop }), AppsRefused, shop);
  // The window would take these for a step of the sign-in.
  for (const shop of ['auth', 'signup', 'sso', 'onboarding'])
    assert.throws(() => call('openShop', { shop }), AppsRefused, shop);
  assert.deepEqual(did, []);
});

test('nothing but a name opens a shop', () => {
  const { did, call } = pretend(true, 'w1');
  const wrong = [
    ...['https://tuturuuu.com/storefront/demo', 'store.tuturuuu.com/demo'],
    ...['..', '.', '/', 'a/b', '/demo', 'demo/', 'demo?x=1', 'demo#x'],
    ...['%2e%2e', '%2e', 'de%6do', 'Demo', 'DEMO', 'a', 'a'.repeat(101), ''],
    ...['-demo', 'demo-', 'my--shop', 'my_shop', 'my shop', ' demo', 'demo '],
    ...['demo\n', '\ndemo', 'demo\nx', 'demo\r', 'demo\u2028', 'demo\0'],
    ...['cửa-hàng', 'dеmo', 'demo@evil.example', 'demo\\x'],
    ...[null, undefined, 12, true, ['demo'], { name: 'demo' }],
  ];
  for (const shop of wrong)
    assert.throws(() => call('openShop', { shop }), AppsRefused, `${shop}`);
  for (const value of [
    { shop: 'demo', app: 'storefront' },
    { app: 'storefront' },
    ...[{}, null, 'demo', ['demo']],
  ])
    assert.throws(() => call('openShop', value), AppsRefused);
  assert.deepEqual(did, []);
});

test('no shop opens offline, or before the sign-in is known', () => {
  for (const { did, call } of [
    pretend(true, 'w1', true),
    pretend(false, null, true),
    pretend(null),
  ]) {
    assert.throws(() => call('openShop', { shop: 'demo' }), AppsRefused);
    assert.deepEqual(did, []);
  }
});

test('what is typed or pasted becomes a name, or nothing', () => {
  const name = (typed: string) => {
    const found = typedShop(typed);
    return found.is === 'shop' ? found.name : found.is;
  };
  for (const typed of [
    ...['my-shop', ' My-Shop ', 'store.tuturuuu.com/my-shop'],
    'https://store.tuturuuu.com/my-shop?utm=1#top',
    'https://storefront.tuturuuu.com/vi/my-shop/products/12',
    'https://storefront.tuturuuu.com/store/my-shop',
    'https://tuturuuu.com/storefront/my-shop',
    'tuturuuu.com/storefront/en/my-shop/cart',
  ])
    assert.equal(name(typed), 'my-shop', typed);
  for (const typed of [
    'https://example.com/my-shop',
    'https://store.tuturuuu.com.evil.example/my-shop',
    'https://store.tuturuuu.com@evil.example/my-shop',
    'https://anna@store.tuturuuu.com/my-shop',
    'https://store.tuturuuu.com:8443/my-shop',
    'https://tuturuuu.com/my-shop',
    'https://tuturuuu.com/storefront',
    'https://store.tuturuuu.com/',
    'https://store.tuturuuu.com/orders',
    'https://store.tuturuuu.com/%2e%2e%2fadmin',
    ...['javascript:alert(1)', 'file:///etc/hosts', '..', 'a/b', 'https://'],
  ])
    assert.equal(name(typed), 'other-link', typed);
  for (const typed of ['a', 'my shop', 'cửa-hàng', 'orders', '-x-'])
    assert.equal(name(typed), 'no-name', typed);
  for (const typed of ['', '  ', '\n']) assert.equal(name(typed), 'nothing');
});

test('Tasks leaves for the website only after a click, signed in and online', () => {
  assert.ok(AFTER_A_CLICK.includes('onlineTasks'));
  for (const signedIn of [false, true])
    for (const offline of [false, true])
      for (const own of [['tasks'], []] as const) {
        const { call, did } = pretend(signedIn, 'cached', offline, [...own]);
        assert.throws(() => call('onlineTasks', { url: 'x' }), AppsRefused);
        if (signedIn && !offline && own.length) {
          call('onlineTasks', {});
          assert.equal(did.length, 1);
          assert.match(did[0] ?? '', /^web https:\/\/tuturuuu\.com\/tasks\b/);
        } else {
          assert.throws(() => call('onlineTasks', {}), AppsRefused);
          assert.deepEqual(did, []);
        }
      }
});

test('Track opens the local page offline with or without an account and web access is explicit', () => {
  assert.ok(AFTER_A_CLICK.includes('onlineTrack'));
  for (const signedIn of [false, true]) {
    for (const offline of [false, true]) {
      const { call, did } = pretend(signedIn, 'cached', offline, ['track']);
      call('open', { app: 'track' });
      assert.deepEqual(did, ['here track']);
      assert.throws(() => call('onlineTrack', { url: 'other' }), AppsRefused);
      if (offline || !signedIn)
        assert.throws(() => call('onlineTrack', {}), AppsRefused);
      else {
        call('onlineTrack', {});
        assert.deepEqual(did, [
          'here track',
          'web https://tuturuuu.com/track/cached?source=sidebar-apps',
        ]);
      }
    }
  }
});
