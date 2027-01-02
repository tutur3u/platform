import assert from 'node:assert/strict';
import test from 'node:test';
import {
  localDestination,
  protocolUrlFromArgv,
  resolveOpenLink,
} from '../src/main/deep-link.ts';

const open = (rest: string) =>
  resolveOpenLink(`com.tuturuuu.desktop.nightly://open${rest}`);

for (const [rest, expected] of [
  ['', '/'],
  ['/', '/'],
  ['/tasks', '/tasks'],
  [
    '/en/personal/tasks?view=board#today',
    '/en/personal/tasks?view=board#today',
  ],
  ['/finance/wallets/1', '/finance/wallets/1'],
  ['/caf%C3%A9', '/caf%C3%A9'],
  ['/docs/a%20b', '/docs/a%20b'],
  ['/tasks?q=metadata:x', '/tasks?q=metadata:x'],
  ['/personal/tasks/today/api', '/personal/tasks/today/api'],
] as const)
  test(`opens ${rest || '(empty)'}`, () => {
    assert.equal(open(rest), `https://tuturuuu.com${expected}`);
  });

test('the scheme and host are case-insensitive', () => {
  assert.equal(
    resolveOpenLink('COM.Tuturuuu.Desktop.Nightly://OPEN/tasks'),
    'https://tuturuuu.com/tasks'
  );
});

for (const rest of [
  '//evil.example',
  '///evil.example',
  '/%2F/evil.example',
  '/%2Fevil.example',
  '/%252Fevil.example',
  '/%25252Fevil.example',
  '/%2525252525252Fevil.example',
  '/tasks//evil.example',
  '/\\evil.example',
  '/%5Cevil.example',
  '/%255Cevil.example',
  '/https://evil.example',
  '/https:evil.example',
  '/https%3A%2F%2Fevil.example',
  '/javascript:alert(1)',
  '/JavaScript%3Aalert(1)',
  '/data:text/html,x',
  '/../evil',
  '/a/../../evil',
  '/%2e%2e/evil',
  '/a/%2E%2E%2Fapi',
  '/./tasks',
  '/tasks%0d%0aLocation:x',
  '/tasks%00',
  '/tasks\n',
  '/tasks\t',
  '/ta sks',
  '/%E0%A4%A',
  '/api/auth/logout',
  '/auth/recovery/confirm?token=x',
  '/en/auth/recovery/confirm?token=x',
  '/%61uth/recovery/confirm?token=x',
  '/verify-token?token=x',
  '/finance/verify-token?token=x',
  '/API/auth/logout',
  '/%61pi/auth/callback?code=x',
  '/finance/api/x',
  '/en/finance/api/x',
  '/login?returnUrl=https://evil.example',
  '/login?returnUrl=https%3A%2F%2Fevil.example',
  '/login?returnUrl=https%253A%252F%252Fevil.example',
  '/login?nextUrl=//evil.example',
  '/login?nextUrl=%5C%5Cevil.example',
  '/login?nextUrl=javascript:alert(1)',
  '/tasks#//evil.example',
  '.evil.example/tasks',
  '@evil.example/tasks',
  ':443/tasks',
  'er/tasks',
  `/${'a'.repeat(4096)}`,
])
  test(`rejects ${JSON.stringify(rest.slice(0, 50))}`, () => {
    assert.equal(open(rest), null);
  });

for (const raw of [
  '',
  'https://tuturuuu.com/tasks',
  'com.tuturuuu.desktop.nightly://login-callback?code=x',
  'com.tuturuuu.desktop.nightly:/open/tasks',
  'com.tuturuuu.desktop.nightly:open/tasks',
  'com.tuturuuu.desktop.nightly://evil.example/open/tasks',
  'com.tuturuuu.desktop.nightly://user@open/tasks',
  'com.tuturuuu.app.mobile://open/tasks',
  ' com.tuturuuu.desktop.nightly://open/tasks',
])
  test(`rejects ${raw || '(empty)'}`, () => {
    assert.equal(resolveOpenLink(raw), null);
  });

test('finds the protocol link among launch arguments', () => {
  const url = 'com.tuturuuu.desktop.nightly://open/tasks';
  assert.equal(protocolUrlFromArgv(['/app', '--flag', url]), url);
  assert.equal(protocolUrlFromArgv(['/app', `--url=${url}`]), null);
  assert.equal(protocolUrlFromArgv(['/app', 'https://tuturuuu.com']), null);
});

test('only first-party Lumen shortcuts name a local page, never team Chat', () => {
  for (const path of [
    ...['/lumen', '/vi/research/', '/desktop/lab?from=apps'],
    ...['/mira', '/vi/rewise', '/mira?source=sidebar-apps'],
  ])
    assert.equal(localDestination(open(path) ?? ''), 'lumen');
  for (const url of [
    'https://example.org/lumen',
    'https://tuturuuu.com/chat',
    'https://tuturuuu.com/tasks/lumen',
    'https://tuturuuu.com/rewise/personal/c/1',
  ])
    assert.equal(localDestination(url), null);
});

test('old Git links open Apps without treating other sites as shortcuts', () => {
  for (const path of [
    '/git',
    '/en/git/user/repo',
    '/vi/git?source=sidebar-apps',
  ])
    assert.equal(localDestination(open(path) ?? ''), 'apps');
  assert.equal(localDestination('https://example.org/git'), null);
});
