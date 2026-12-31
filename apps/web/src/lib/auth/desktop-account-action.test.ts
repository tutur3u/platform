import { describe, expect, it } from 'vitest';
import { isDesktopAccountAction } from './desktop-account-action';

const action = { 'x-tuturuuu-account-action': '1' };
const request = (headers: Record<string, string>, method = 'POST') => ({
  headers: new Headers(headers),
  method,
});

describe('a POST that the desktop app sends itself', () => {
  it.each([action, { ...action, 'sec-fetch-site': 'none' }])(
    'accepts %j',
    (headers) => {
      expect(isDesktopAccountAction(request(headers))).toBe(true);
    }
  );

  it.each<Record<string, string>>([
    {},
    { 'x-tuturuuu-account-action': '' },
    { 'x-tuturuuu-account-action': 'true' },
    { ...action, origin: 'https://tuturuuu.com' },
    { ...action, origin: 'null' },
    { ...action, referer: 'https://attacker.invalid/' },
    { ...action, 'sec-fetch-site': '' },
    { ...action, 'sec-fetch-site': 'same-origin' },
    { ...action, 'sec-fetch-site': 'same-site' },
    { ...action, 'sec-fetch-site': 'cross-site' },
  ])('refuses %j', (headers) => {
    expect(isDesktopAccountAction(request(headers))).toBe(false);
  });

  it.each(['GET', 'HEAD', 'PUT', 'DELETE', 'OPTIONS'])(
    'refuses %s',
    (method) => {
      expect(isDesktopAccountAction(request(action, method))).toBe(false);
    }
  );
});
