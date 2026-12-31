import { expect, it } from 'vitest';
import { isDesktopCheckPath } from './desktop-check';

it('matches only the desktop check', () => {
  const root = '/native-integrity/desktop-check';
  expect(isDesktopCheckPath(root)).toBe(true);
  for (const path of [
    '/desktop-check',
    '/native-integrity/turnstile',
    '/native-integrity',
    root + '/',
    root + '-extra',
    root + '/extra',
    '/vi' + root,
  ]) {
    expect(isDesktopCheckPath(path)).toBe(false);
  }
});
