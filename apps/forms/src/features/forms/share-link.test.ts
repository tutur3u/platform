// @vitest-environment node
import { APP_BASE_GLOBAL } from '@tuturuuu/start-bridge/app-url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  canCopyShareLink,
  getSharedFormLink,
  getSharedFormPath,
  SHARE_CODE_PATTERN,
} from './share-link';

type BaseGlobal = { [APP_BASE_GLOBAL]?: string };
const baseGlobal = globalThis as BaseGlobal;
afterEach(() => {
  delete baseGlobal[APP_BASE_GLOBAL];
});

describe('shared form link', () => {
  it('points at the public /f/<code> page on the forms origin', () => {
    expect(getSharedFormPath('xdEukB2AXhjE')).toBe('/f/xdEukB2AXhjE');
    expect(
      getSharedFormLink('xdEukB2AXhjE', 'https://forms.tuturuuu.com')
    ).toBe('https://forms.tuturuuu.com/f/xdEukB2AXhjE');
  });

  // GH-1089: the apex mount serves Forms under /forms, so the link must carry
  // the base or it lands on a Web 404.
  it('keeps the /forms base on the tuturuuu.com mount', () => {
    baseGlobal[APP_BASE_GLOBAL] = '/forms';
    expect(getSharedFormLink('xdEukB2AXhjE', 'https://tuturuuu.com')).toBe(
      'https://tuturuuu.com/forms/f/xdEukB2AXhjE'
    );
  });

  it('accepts generated codes and rejects path-shaped input', () => {
    expect(SHARE_CODE_PATTERN.test('xdEukB2AXhjE')).toBe(true);
    for (const bad of ['', 'abc', '../etc', 'a/b', 'a.b', 'a%2fb', 'abcdef\n'])
      expect(SHARE_CODE_PATTERN.test(bad)).toBe(false);
  });

  it('copies only the link of a published form with no unsaved edits', () => {
    expect(canCopyShareLink('xdEukB2AXhjE', 'published', false)).toBe(true);
    expect(canCopyShareLink('xdEukB2AXhjE', 'published', true)).toBe(false);
    for (const status of ['draft', 'closed', undefined])
      expect(canCopyShareLink('xdEukB2AXhjE', status, false)).toBe(false);
    for (const code of [null, undefined, ''])
      expect(canCopyShareLink(code, 'published', false)).toBe(false);
  });
});
