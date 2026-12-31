import { describe, expect, it } from 'vitest';
import { getMountedAppReturnUrl } from './mounted-app-return';
import {
  DEEP_LINK,
  INACTIVE_MOUNT_APPS,
  verifyTokenUrl,
} from './mounted-return-fixtures';

const APEX = 'https://tuturuuu.com';
const resolve = (url: string) => getMountedAppReturnUrl(new URL(url));

const ACCEPTED = [
  ['the app root', '/', '/forms'],
  ['no nextUrl', undefined, '/forms'],
  ['a root query', '/?tab=mine', '/forms?tab=mine'],
  ['a root fragment', '/#new', '/forms#new'],
  ['a query and fragment', '/f/a?x=1&y=%2F#top', '/forms/f/a?x=1&y=%2F#top'],
  ['an escaped page name', '/f/a%20b', '/forms/f/a%20b'],
  ['an escaped slash in a name', '/f/a%2Fb', '/forms/f/a%2Fb'],
  ['an accented name', '/f/%C3%A9t%C3%A9', '/forms/f/%C3%A9t%C3%A9'],
  ['an encoded query', '/f/a?q=a%20b%26c', '/forms/f/a?q=a%20b%26c'],
  ['a localized page', '/vi/f/a', '/forms/vi/f/a'],
  ['a path that carries the base', '/forms/f/a', '/forms/f/a'],
  ['the base itself', '/forms', '/forms'],
  ['a page that starts like the base', '/forms-old', '/forms/forms-old'],
  ['a page named after another app', '/admin/users', '/forms/admin/users'],
  ['a page named after an active app', '/tasks', '/forms/tasks'],
] as const;

const REFUSED = [
  'https://evil.test/x',
  'javascript:alert(1)',
  'f/a',
  '',
  '%2F',
  '%2f',
  '%2Ff%2Fa',
  '%2ff%2fa',
  '%2F%2Fother',
  '%2f%2fother',
  '%252Ff%252Fa',
  '%252ff%252fa',
  '%5C%5Cexample.com',
  '%5c%5cexample.com',
  'x',
  '-old/f/a',
  '/../formsx',
  '/../settings',
  '/%2e%2e/settings',
  '//example.com',
  '/\\example.com',
  '//evil.test',
  '///evil.test',
  '/\\evil.test',
  '\\\\evil.test',
  '/%2fevil.test',
  '/%252fevil.test',
  '/%2f%2fevil.test',
  '/%5cevil.test',
  '/%255cevil.test',
  '/\tevil.test',
  '/%0d%0aevil.test',
  '/../admin',
  '/..',
  '/./../admin',
  '/f/../../admin',
  '/%2e%2e/admin',
  '/%2E./admin',
  '/%252e%252e/admin',
  '/%252525252e%252525252e/admin',
  '/..%2fadmin',
  '/..%5cadmin',
  '/f%3f/%2e%2e/%2e%2e/admin',
  '/forms/../admin',
  '/forms/%2e%2e/admin',
  '/forms//evil.test',
  '/%zz',
  '/login',
  '/login/',
  '/en/login?next=%2Flogin',
  '/%6cogin',
  '/%256cogin',
  '//login',
  '/verify-token?nextUrl=%2Fverify-token',
  '/vi/verify-token',
  '/forms/verify-token?nextUrl=%2Ff%2Fa',
  '/forms/login',
  '/api/auth/callback?returnUrl=https%3A%2F%2Fevil.test',
];

describe('getMountedAppReturnUrl', () => {
  it.each(INACTIVE_MOUNT_APPS)(
    'returns %s to its page under %s',
    (_app, base) => {
      expect(resolve(verifyTokenUrl(base, DEEP_LINK))).toBe(
        `${APEX}${base}${DEEP_LINK}`
      );
    }
  );

  it.each(ACCEPTED)('keeps %s', (_name, nextUrl, expected) => {
    expect(resolve(verifyTokenUrl('/forms', nextUrl))).toBe(APEX + expected);
  });

  it.each([
    ['/forms/en', '/forms/f/a'],
    ['/forms/vi', '/forms/f/a'],
    ['/lms/learn', '/lms/learn/f/a'],
    ['/lms/learn/vi', '/lms/learn/f/a'],
    ['/learn', '/learn/f/a'],
    ['/admin', '/admin/f/a'],
  ])('reads the callback at %s', (base, expected) => {
    expect(resolve(verifyTokenUrl(base, '/f/a'))).toBe(APEX + expected);
  });

  it.each(REFUSED)(
    'sends the refused nextUrl %j to the app root',
    (nextUrl) => {
      expect(resolve(verifyTokenUrl('/forms', nextUrl))).toBe(`${APEX}/forms`);
    }
  );

  it.each(INACTIVE_MOUNT_APPS)(
    'ends inside %s for every accepted or refused nextUrl',
    (_app, base) => {
      const inputs = [...ACCEPTED.map(([, nextUrl]) => nextUrl), ...REFUSED];
      const outside = inputs.filter((nextUrl) => {
        const target = new URL(resolve(verifyTokenUrl(base, nextUrl)) ?? '');
        const { origin, pathname } = target;
        return !(
          origin === APEX &&
          (pathname === base || pathname.startsWith(`${base}/`))
        );
      });
      expect(outside).toEqual([]);
    }
  );

  it.each([
    'https://tuturuuu.com/verify-token?nextUrl=/x',
    'https://tuturuuu.com/vi/verify-token?nextUrl=/x',
    'https://tuturuuu.com/not-an-app/verify-token?nextUrl=/x',
    'https://tuturuuu.com/platform/verify-token?nextUrl=/x',
    'https://tuturuuu.com/constructor/verify-token?nextUrl=/x',
    'https://tuturuuu.com/mastermind/verify-token?nextUrl=/x',
    'https://tuturuuu.com/Forms/verify-token?nextUrl=/x',
    'https://tuturuuu.com/forms-old/verify-token?nextUrl=/x',
    'https://tuturuuu.com/lms/other/verify-token?nextUrl=/x',
    'https://tuturuuu.com/forms/fr/verify-token?nextUrl=/x',
    'https://tuturuuu.com/forms/en/vi/verify-token?nextUrl=/x',
    'https://tuturuuu.com/forms//verify-token?nextUrl=/x',
    'https://tuturuuu.com//forms/verify-token?nextUrl=/x',
    'https://tuturuuu.com/forms/x/verify-token?nextUrl=/x',
    'https://tuturuuu.com/forms/verify-token/x?nextUrl=/x',
    'https://tuturuuu.com/forms/f/a',
    'https://user:pass@tuturuuu.com/forms/verify-token?nextUrl=/x',
    'https://tuturuuu.com:8443/forms/verify-token?nextUrl=/x',
    'https://tuturuuu.com.evil.test/forms/verify-token?nextUrl=/x',
    'https://evil.test/forms/verify-token?nextUrl=/x',
    'https://forms.tuturuuu.com/verify-token?nextUrl=/x',
    'https://forms.tuturuuu.com/forms/verify-token?nextUrl=/x',
    'https://web.staging.tutur3u.com/forms/verify-token?nextUrl=/x',
    'https://tuturuuu.localhost/forms/verify-token?nextUrl=/x',
  ])('leaves %s to its own handling', (url) => {
    expect(resolve(url)).toBeNull();
  });
});
