// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_WEB_API_ORIGIN,
  resolveWebApiOrigin,
} from './start-bridge.config';

describe('lettin resolveWebApiOrigin', () => {
  it('defaults to https://tuturuuu.com when unset', () => {
    expect(resolveWebApiOrigin({})).toBe(DEFAULT_WEB_API_ORIGIN);
  });

  it('admits allowlisted https Web origins and extra configured hosts', () => {
    expect(
      resolveWebApiOrigin({ INTERNAL_WEB_API_ORIGIN: 'https://tuturuuu.com' })
    ).toBe('https://tuturuuu.com');
    expect(
      resolveWebApiOrigin({
        INTERNAL_WEB_API_ORIGIN: 'https://web-api.tuturuuu.com',
      })
    ).toBe('https://web-api.tuturuuu.com');
    expect(
      resolveWebApiOrigin({
        INTERNAL_WEB_API_ORIGIN: 'https://central.invalid',
        TUTURUUU_WEB_API_HOSTS: 'central.invalid',
      })
    ).toBe('https://central.invalid');
  });

  it.each([
    '',
    'http://tuturuuu.com',
    'https://evil.example.com',
    'https://tuturuuu.com:8443',
    'https://user:pass@tuturuuu.com',
    'https://tuturuuu.com/api',
    'https://tuturuuu.com?x=1',
    'https://tuturuuu.com#frag',
    'not-a-url',
  ])('refuses invalid or unlisted origin %j', (value) => {
    expect(() =>
      resolveWebApiOrigin({ INTERNAL_WEB_API_ORIGIN: value })
    ).toThrow();
  });
});
