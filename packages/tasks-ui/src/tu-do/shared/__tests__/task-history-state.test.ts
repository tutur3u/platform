import { afterEach, describe, expect, it } from 'vitest';
import { previewEntryState, restoredEntryState } from '../task-history-state';

afterEach(() => window.history.replaceState(null, '', '/'));

describe('task preview history state', () => {
  it('advances the router index for a preview entry and keeps it when restoring', () => {
    window.history.replaceState(
      { __TSR_index: 4, key: 'a', __TSR_key: 'a', __NA: true },
      '',
      '/board'
    );

    const preview = previewEntryState('/board');
    expect(preview).toMatchObject({
      __TSR_index: 5,
      __fakeTaskUrl: true,
      originalPathname: '/board',
    });
    expect(preview.key).toBe(preview.__TSR_key);
    // Framework-internal state is never copied: Next.js ignores writes that carry it.
    expect(preview).not.toHaveProperty('__NA');

    window.history.pushState(preview, '', '/board?task=t1');
    expect(restoredEntryState()).toMatchObject({ __TSR_index: 5 });
  });

  it('writes no router keys when the history has none', () => {
    window.history.replaceState(null, '', '/board');
    expect(previewEntryState(null)).toEqual({
      __fakeTaskUrl: true,
      originalPathname: null,
    });
    expect(restoredEntryState()).toEqual({});
  });
});
