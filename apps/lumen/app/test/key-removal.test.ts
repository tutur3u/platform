import { expect, test } from 'bun:test';
import { en } from '../src/ui/i18n/en';
import { vi } from '../src/ui/i18n/vi';
import { removalNotice } from '../src/ui/key-removal';

test('Settings reports a removal the keychain could not confirm, in English and Vietnamese', () => {
  expect(removalNotice({ keychainChecked: false })).toBe('keys.removalPending');
  expect(removalNotice({ keychainChecked: true })).toBeNull();
  expect(removalNotice(null)).toBeNull();
  for (const messages of [en, vi]) {
    for (const key of ['keys.removalPending', 'keys.removing', 'error.key_removal_pending'] as const) {
      expect(messages[key].length).toBeGreaterThan(10);
    }
  }
  expect(vi['keys.removalPending']).not.toBe(en['keys.removalPending']);
});
