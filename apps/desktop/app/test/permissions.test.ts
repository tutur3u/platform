import assert from 'node:assert/strict';
import test from 'node:test';
import { FIRST_PARTY_HOSTS } from '../src/main/config.ts';
import { isPermissionAllowed } from '../src/main/permissions.ts';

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
