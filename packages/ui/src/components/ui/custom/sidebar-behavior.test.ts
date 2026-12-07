import { describe, expect, it } from 'vitest';
import { normalizeSidebarBehavior } from './sidebar-behavior';

describe('sidebar behavior', () => {
  it('reads the retired hidden value as minimal', () => {
    expect(normalizeSidebarBehavior('hidden')).toBe('minimal');
  });

  it.each([undefined, null, '', 'Hidden', 'floating', 1, {}])(
    'rejects %j',
    (value) => {
      expect(normalizeSidebarBehavior(value)).toBeNull();
    }
  );
});
