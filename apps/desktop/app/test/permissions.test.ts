import assert from 'node:assert/strict';
import test from 'node:test';
import { FIRST_PARTY_HOSTS } from '../src/main/config.ts';
import { isPermissionAllowed } from '../src/main/permissions.ts';
import {
  canShareScreen,
  canShareSound,
  meetState,
  mayShareScreen,
  shareChoice,
  type ShareQuery,
  wantsToolbar,
  windowHeight,
} from '../src/main/screen-share/rules.ts';

const ask = (
  permission: string,
  pageUrl: string | undefined,
  requestingUrl: string | undefined = pageUrl
) => isPermissionAllowed({ permission, pageUrl, requestingUrl });

const MEET_PAGES = [
  'https://meet.tuturuuu.com/',
  'https://meet.tuturuuu.com/personal/rooms/1?x=1',
  'https://tuturuuu.com/meet',
  'https://tuturuuu.com/meet/e/standup',
  'https://tuturuuu.com/en/meet/r/abc',
  'https://tuturuuu.com/vi/meet',
];

for (const page of MEET_PAGES)
  test(`${page} may use the camera and microphone, not the screen`, () => {
    assert.ok(ask('media', page));
    assert.equal(ask('display-capture', page), false);
    // Electron's check handler reports an origin, not a full address.
    assert.ok(ask('media', page, `${new URL(page).origin}/`));
  });

for (const page of [
  'https://tuturuuu.com/',
  'https://tuturuuu.com/tasks',
  'https://tuturuuu.com/meeting',
  'https://tuturuuu.com/meet-notes',
  'https://tuturuuu.com/Meet',
  'https://tuturuuu.com/fr/meet',
  'https://tuturuuu.com/tasks/meet',
  'https://tuturuuu.com/meet/../tasks',
  'https://tuturuuu.com/meet%2F..%2Ftasks',
  'https://tuturuuu.com/tasks?next=/meet',
  'https://tuturuuu.com/tasks#/meet',
  'https://finance.tuturuuu.com/meet',
  'https://calendar.tuturuuu.com/meet',
  'https://meet.tuturuuu.com.evil.example/',
  'https://evil.example/meet',
  'http://meet.tuturuuu.com/',
  'https://meet.tuturuuu.com:8443/',
  'https://user@meet.tuturuuu.com/',
  'data:text/html,meet',
  'about:blank',
  '',
])
  test(`${page || '(empty)'} gets no media`, () => {
    assert.equal(ask('media', page), false);
    assert.equal(ask('display-capture', page), false);
  });

test('a frame from another origin inside Meet gets no media', () => {
  for (const frame of [
    'https://evil.example/',
    'https://tuturuuu.com/',
    'null',
    '',
  ])
    assert.equal(ask('media', 'https://meet.tuturuuu.com/', frame), false);
});

test('a Meet frame inside another page gets no media', () => {
  assert.equal(
    ask('media', 'https://tuturuuu.com/tasks', 'https://meet.tuturuuu.com/'),
    false
  );
});

test("Lumen's page gets nothing by the rule of the websites", () => {
  const page = 'http://127.0.0.1:50000/';
  for (const permission of ['media', 'fullscreen', 'clipboard-sanitized-write'])
    assert.equal(ask(permission, page), false, permission);
});

test('missing context is denied', () => {
  assert.equal(
    isPermissionAllowed({
      permission: 'media',
      pageUrl: undefined,
      requestingUrl: 'https://meet.tuturuuu.com/',
    }),
    false
  );
});

for (const permission of [
  'geolocation',
  'notifications',
  'midi',
  'midiSysex',
  'clipboard-read',
  'deprecated-sync-clipboard-read',
  'automatic-fullscreen',
  'pointerLock',
  'openExternal',
  'hid',
  'serial',
  'usb',
  'idle-detection',
  'mediaKeySystem',
  'speaker-selection',
  'unknown',
  '',
])
  test(`Meet does not get ${permission || 'an unnamed permission'}`, () => {
    for (const page of MEET_PAGES) assert.equal(ask(permission, page), false);
  });

const FIRST_PARTY_PAGES = [
  ...[...FIRST_PARTY_HOSTS].map((host) => `https://${host}/`),
  'https://tuturuuu.com/tasks?view=board',
  ...MEET_PAGES,
];

for (const page of FIRST_PARTY_PAGES)
  test(`${page} may copy to the clipboard but not read it`, () => {
    assert.ok(ask('clipboard-sanitized-write', page));
    assert.ok(
      ask('clipboard-sanitized-write', page, `${new URL(page).origin}/`)
    );
    assert.equal(ask('clipboard-read', page), false);
    assert.equal(ask('deprecated-sync-clipboard-read', page), false);
  });

for (const page of [
  'https://evil.example/',
  'https://tuturuuu.com.evil.example/',
  'https://sub.finance.tuturuuu.com/',
  'http://tuturuuu.com/',
  'https://tuturuuu.com:8443/',
  'https://user@tuturuuu.com/',
  'data:text/html,copy',
  'about:blank',
  '',
])
  test(`${page || '(empty)'} may not copy to the clipboard`, () => {
    assert.equal(ask('clipboard-sanitized-write', page), false);
  });

test('a frame from another origin may not copy to the clipboard', () => {
  for (const frame of [
    'https://evil.example/',
    'https://finance.tuturuuu.com/',
    'http://tuturuuu.com/',
    'null',
    '',
  ])
    assert.equal(
      ask('clipboard-sanitized-write', 'https://tuturuuu.com/', frame),
      false
    );
  assert.equal(
    isPermissionAllowed({
      permission: 'clipboard-sanitized-write',
      pageUrl: 'https://tuturuuu.com/',
      requestingUrl: undefined,
    }),
    false
  );
});

test('fullscreen is allowed on Meet pages only', () => {
  for (const page of MEET_PAGES) assert.ok(ask('fullscreen', page));
  for (const page of [
    'https://tuturuuu.com/',
    'https://tuturuuu.com/tasks',
    'https://tuturuuu.com/meet-notes',
    'https://finance.tuturuuu.com/meet',
    'https://evil.example/meet',
  ])
    assert.equal(ask('fullscreen', page), false);
});

test('a frame from another origin inside Meet gets no fullscreen', () => {
  for (const frame of ['https://evil.example/', 'https://tuturuuu.com/', ''])
    assert.equal(ask('fullscreen', 'https://meet.tuturuuu.com/', frame), false);
});

const ROOM = 'https://tuturuuu.com/meet/r/abc';
const share = (given: Partial<ShareQuery> = {}) =>
  mayShareScreen({
    pageUrl: ROOM,
    requestingUrl: ROOM,
    isMainFrame: true,
    isLocked: false,
    isInFront: true,
    ...given,
  });

test('only the Meet page in front of the person may ask for the screen', () => {
  for (const page of MEET_PAGES)
    assert.ok(share({ pageUrl: page, requestingUrl: page }));
  assert.equal(share({ isMainFrame: false }), false);
  assert.equal(share({ isLocked: true }), false);
  assert.equal(share({ isInFront: false }), false);
  assert.equal(share({ requestingUrl: 'https://evil.example/' }), false);
  assert.equal(share({ requestingUrl: 'https://meet.tuturuuu.com/' }), false);
  for (const page of [
    'https://tuturuuu.com/tasks',
    'https://tuturuuu.com/meet-notes',
    'https://evil.example/meet',
    'http://meet.tuturuuu.com/',
    '',
  ])
    assert.equal(share({ pageUrl: page, requestingUrl: page }), false);
});

test('older systems share no screen, or no sound with it', () => {
  assert.ok(canShareScreen('darwin', '13.0', 'nightly'));
  assert.ok(canShareScreen('darwin', '26.0', 'nightly'));
  assert.equal(canShareScreen('darwin', '12.7.6', 'nightly'), false);
  assert.equal(canShareScreen('win32', '15.0', 'nightly'), false);
  assert.equal(canShareScreen('darwin', '', 'nightly'), false);
  for (const channel of ['canary', 'nightly', 'dev'] as const)
    assert.ok(canShareScreen('darwin', '26.0', channel));
  assert.equal(canShareScreen('darwin', '26.0', 'stable'), false);
  assert.ok(canShareSound('14.2'));
  assert.ok(canShareSound('15.0'));
  assert.equal(canShareSound('14.1.2'), false);
});

test('only what the panel showed can be chosen, and sound only on purpose', () => {
  const shown = new Set(['screen:1:0']);
  assert.deepEqual(shareChoice({ id: 'screen:1:0', sound: 'yes' }, shown), {
    id: 'screen:1:0',
    sound: false,
    motion: false,
  });
  for (const value of [null, 'screen:1:0', {}, { id: 'screen:2:0' }])
    assert.equal(shareChoice(value, shown), null);
});

test('the page can’t make its floating window vanish or cover the screen', () => {
  assert.equal(windowHeight(300.4, 800), 300);
  for (const value of [0, -5, Number.NaN, 'x', undefined])
    assert.equal(windowHeight(value, 800), 72);
  assert.equal(windowHeight(9_999, 800), 640);
  assert.equal(windowHeight(9_999, 500), 500);
});

test('the toolbar comes at the upper edge and stays while it is used', () => {
  const display = { x: 1440, y: -200, width: 1920, height: 1080 };
  const bar = { x: 2200, y: -160, width: 400, height: 76 };
  assert.ok(wantsToolbar({ x: 1500, y: -199 }, display, null));
  assert.equal(wantsToolbar({ x: 2300, y: -120 }, display, null), false);
  assert.ok(wantsToolbar({ x: 2300, y: -120 }, display, bar));
  assert.equal(wantsToolbar({ x: 2300, y: 100 }, display, bar), false);
  assert.equal(wantsToolbar({ x: 1500, y: -120 }, display, bar), false);
});

test('of Meet’s buttons only their state comes through', () => {
  const nothing = { microphone: null, camera: null, canChange: false };
  for (const value of [null, undefined, 'x', {}])
    assert.deepEqual(meetState(value), nothing);
  assert.deepEqual(
    meetState({ microphone: { isOff: true, label: 'x' }, canChange: 1 }),
    { microphone: { isOff: true }, camera: null, canChange: true }
  );
});
