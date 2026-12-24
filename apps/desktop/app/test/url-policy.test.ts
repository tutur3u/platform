import assert from 'node:assert/strict';
import test from 'node:test';
import {
  FIRST_PARTY_HOSTS,
  OAUTH_CALLBACK_URL,
  OAUTH_START_URL,
} from '../src/main/config.ts';
import {
  blockCode,
  decideNavigation,
  decideWindowOpen,
  isFirstPartyUrl,
} from '../src/main/url-policy.ts';

test('the window hosts exactly the seven first-party hosts', () => {
  assert.deepEqual([...FIRST_PARTY_HOSTS].sort(), [
    'calendar.tuturuuu.com',
    'finance.tuturuuu.com',
    'forms.tuturuuu.com',
    'marketing.tuturuuu.com',
    'meet.tuturuuu.com',
    'tasks.tuturuuu.com',
    'tuturuuu.com',
  ]);
  for (const host of FIRST_PARTY_HOSTS)
    assert.equal(
      decideNavigation(`https://${host}/path?q=1#top`).action,
      'allow',
      host
    );
});

test('the default port and letter case do not change the host', () => {
  assert.ok(isFirstPartyUrl('https://tuturuuu.com:443/'));
  assert.ok(isFirstPartyUrl('HTTPS://TUTURUUU.COM/'));
});

for (const url of [
  'http://tuturuuu.com/',
  'https://tuturuuu.com:8443/',
  'https://www.tuturuuu.com/',
  'https://mail.tuturuuu.com/',
  // An outside company serves the documentation.
  'https://docs.tuturuuu.com/',
  'https://tuturuuu.com.evil.example/',
  'https://eviltuturuuu.com/',
  'https://evil.example/tuturuuu.com',
  'https://evil.example/?next=https://tuturuuu.com',
  'https://evil.example#tuturuuu.com',
  'https://tuturuuu.com./',
  'https://tuturuuu.co/',
  'https://xn--ttruuu-6ya.com/',
  'https://accounts.google.com/o/oauth2/v2/auth?client_id=x',
  'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
  'https://github.com/login/oauth/authorize',
  'https://appleid.apple.com/auth/authorize',
  'https://nzamlzqfdwaaxdefwraj.supabase.co/storage/v1/object/public/a.png',
  'mailto:hello@tuturuuu.com',
])
  test(`opens in the system browser: ${url}`, () => {
    assert.equal(isFirstPartyUrl(url), false);
    assert.equal(decideNavigation(url).action, 'external');
  });

for (const [url, reason] of [
  ['https://tuturuuu.com@evil.example/', 'credentials-in-url'],
  ['https://user:pass@tuturuuu.com/', 'credentials-in-url'],
  ['javascript:alert(1)', 'unsupported-protocol'],
  ['data:text/html,<h1>x</h1>', 'unsupported-protocol'],
  ['file:///etc/passwd', 'unsupported-protocol'],
  ['blob:https://tuturuuu.com/1', 'unsupported-protocol'],
  ['smb://evil.example/share', 'unsupported-protocol'],
  ['com.tuturuuu.desktop.nightly://open/tasks', 'unsupported-protocol'],
  ['about:blank', 'unsupported-protocol'],
  ['not a url', 'invalid-url'],
  ['', 'invalid-url'],
] as const)
  test(`goes nowhere: ${url || '(empty)'}`, () => {
    assert.deepEqual(decideNavigation(url), { action: 'block', reason });
  });

test('the log names every block reason and nothing else', () => {
  const start = (params: Record<string, string>) =>
    `${OAUTH_START_URL}?${new URLSearchParams(params)}`;
  for (const [url, code] of [
    ['not a url', 'invalid-url'],
    ['file:///etc/passwd', 'unsupported-protocol'],
    ['https://user:pass@tuturuuu.com/', 'credentials-in-url'],
    [start({}), 'invalid-oauth-provider'],
    [start({ provider: 'google' }), 'oauth-without-pkce'],
  ] as const) {
    const decision = decideNavigation(url);
    assert.ok(decision.action === 'block', url);
    assert.equal(blockCode(decision.reason), code);
  }
  assert.equal(blockCode('untrusted-opener'), 'untrusted-opener');
  assert.equal(blockCode('https://user:pass@evil.example/'), 'other');
});

test('a backslash cannot disguise another host', () => {
  assert.equal(
    decideNavigation('https://evil.example\\@tuturuuu.com/').action,
    'external'
  );
});

const APP_PAGE = 'https://tuturuuu.com/tasks';
const FIRST_PARTY_TARGET = 'https://finance.tuturuuu.com/';
const OAUTH_TARGET = `${OAUTH_START_URL}?${new URLSearchParams({
  provider: 'google',
  redirect_to: OAUTH_CALLBACK_URL,
  code_challenge: 'a'.repeat(43),
  code_challenge_method: 's256',
})}`;
const APP_FRAMES = ['https://tuturuuu.com', 'https://forms.tuturuuu.com'];

const open = (
  url: string,
  referrerUrl: string,
  frameOrigins: readonly string[]
) => decideWindowOpen({ url, referrerUrl, frameOrigins });

test('a first-party frame may open pages and start a sign-in', () => {
  const embedded = [...APP_FRAMES, 'https://evil.example'];
  // A page may hide its referrer when nothing foreign shares the window.
  for (const [referrer, frames] of [
    [APP_PAGE, APP_FRAMES],
    [APP_PAGE, embedded],
    ['', APP_FRAMES],
  ] as const) {
    assert.equal(open(FIRST_PARTY_TARGET, referrer, frames).action, 'allow');
    assert.equal(open(OAUTH_TARGET, referrer, frames).action, 'oauth');
  }
});

for (const [name, referrer, frames] of [
  ['another site', 'https://evil.example/', APP_FRAMES],
  ['a lookalike', 'https://tuturuuu.com.evil.example/', APP_FRAMES],
  ['plain HTTP', 'http://tuturuuu.com/', APP_FRAMES],
  ['an invalid referrer', 'null', APP_FRAMES],
  ['a hidden foreign frame', '', [...APP_FRAMES, 'https://evil.example']],
  ['a hidden opaque frame', '', [...APP_FRAMES, 'null']],
  ['no known frame', '', []],
] as const)
  test(`${name} cannot move the window or start a sign-in`, () => {
    for (const url of [FIRST_PARTY_TARGET, OAUTH_TARGET])
      assert.deepEqual(open(url, referrer, frames), {
        action: 'block',
        reason: 'untrusted-opener',
      });
  });

test('an embedded page still opens web links in the system browser', () => {
  const from = 'https://evil.example/';
  assert.equal(open('https://example.com/', from, [from]).action, 'external');
  assert.deepEqual(open('file:///etc/passwd', from, [from]), {
    action: 'block',
    reason: 'unsupported-protocol',
  });
});
