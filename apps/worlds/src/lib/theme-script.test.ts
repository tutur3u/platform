import { runInNewContext } from 'node:vm';
import { expect, it, vi } from 'vitest';
import { WORLDS_THEME_INIT_SCRIPT } from './theme-script.ts';

function applyTheme(
  stored: string | null,
  prefersDark: boolean,
  denyStorage = false
) {
  const classes = new Set(['dark', 'light', 'other']);
  const style = { colorScheme: '' };
  const getItem = vi.fn(() => {
    if (denyStorage) throw new Error('Storage inaccessible');
    return stored;
  });
  const matchMedia = vi.fn(() => ({ matches: prefersDark }));
  runInNewContext(WORLDS_THEME_INIT_SCRIPT, {
    localStorage: { getItem },
    matchMedia,
    document: {
      documentElement: {
        style,
        classList: {
          toggle: (name: string, enabled: boolean) =>
            enabled ? classes.add(name) : classes.delete(name),
        },
      },
    },
  });
  return { classes, style, getItem, matchMedia };
}

it.each([
  ['dark', false, 'dark'],
  ['light', true, 'light'],
  ['system', true, 'dark'],
  [null, false, 'light'],
  ['DARK', false, 'light'],
] as const)(
  'applies preference %s with dark system setting %s',
  (stored, prefersDark, expected) => {
    const state = applyTheme(stored, prefersDark);
    expect(state.classes).toEqual(new Set(['other', expected]));
    expect(state.style.colorScheme).toBe(expected);
    expect(state.getItem).toHaveBeenCalledExactlyOnceWith('theme');
    if (stored === 'dark' || stored === 'light')
      expect(state.matchMedia).not.toHaveBeenCalled();
    else
      expect(state.matchMedia).toHaveBeenCalledExactlyOnceWith(
        '(prefers-color-scheme: dark)'
      );
  }
);

it('falls back to system colour when storage access throws', () => {
  expect(applyTheme(null, true, true).classes).toEqual(
    new Set(['other', 'dark'])
  );
});

it('does not throw when browser APIs are unavailable', () => {
  expect(() => runInNewContext(WORLDS_THEME_INIT_SCRIPT)).not.toThrow();
});
