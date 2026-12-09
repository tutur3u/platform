// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { getLegacySharedFormTarget } from './shared-form-redirect';

const locales = ['en', 'vi'];
const target = (path: string, method = 'GET') =>
  getLegacySharedFormTarget(path, method, locales);

describe('legacy shared form target', () => {
  it.each([
    ['/shared/forms/xdEukB2AXhjE', '/f/xdEukB2AXhjE'],
    ['/vi/shared/forms/xdEukB2AXhjE', '/f/xdEukB2AXhjE'],
    ['/en/shared/forms/Ab_-cd12', '/f/Ab_-cd12'],
  ])('maps %s to %s', (path, expected) => {
    expect(target(path)).toBe(expected);
    expect(target(path, 'HEAD')).toBe(expected);
    expect(target(path, 'get')).toBe(expected);
  });

  it.each(['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'])(
    'does not redirect %s',
    (method) => {
      expect(target('/shared/forms/xdEukB2AXhjE', method)).toBeNull();
    }
  );

  it.each([
    '/shared/forms/',
    '/shared/forms',
    '/shared/forms/xdEukB2AXhjE/',
    '/shared/forms/xdEukB2AXhjE/extra',
    '/shared/forms/abc',
    '/shared/forms/' + 'a'.repeat(33),
    '/xx/shared/forms/xdEukB2AXhjE',
    '/vi/en/shared/forms/xdEukB2AXhjE',
    '/shared/other/xdEukB2AXhjE',
    '/other/forms/xdEukB2AXhjE',
    '/f/xdEukB2AXhjE',
    '/api/v1/shared/forms/xdEukB2AXhjE',
    '//evil.com/shared/forms/xdEukB2AXhjE',
    '/shared/forms//evil.com',
    '/shared/forms/..',
    '/shared/forms/../../x',
    '/shared/forms/%2e%2e',
    '/shared/forms/%2e%2e%2fevil',
    '/shared/forms/abcdef%2fevil',
    '/shared/forms/abcdef%5cevil',
    '/shared/forms/abcdef%252fevil',
    '/shared/forms/abcdef\\evil.com',
    '/shared/forms/\\evil.com',
    '/shared/forms/abcdef.evil',
    '/shared/forms/abcdef\r\nSet-Cookie:x=1',
    '/shared/forms/abcdef%0d%0aSet-Cookie:x=1',
    '/shared/forms/abcdef\n',
    '/shared/forms/abc def',
    'shared/forms/xdEukB2AXhjE',
    '',
  ])('does not redirect %j', (path) => {
    expect(target(path)).toBeNull();
  });

  it('only ever yields a fixed same-origin /f/<code> path', () => {
    for (const path of [
      '/shared/forms/xdEukB2AXhjE',
      '/vi/shared/forms/Ab_-cd12',
    ]) {
      const result = target(path);
      expect(result).toMatch(/^\/f\/[A-Za-z0-9_-]{6,32}$/u);
      expect(
        new URL(result as string, 'https://forms.tuturuuu.com').origin
      ).toBe('https://forms.tuturuuu.com');
    }
  });
});
