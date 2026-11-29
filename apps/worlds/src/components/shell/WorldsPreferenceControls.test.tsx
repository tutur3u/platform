// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { createWorldsTranslator, WORLDS_LOCALES } from '../../i18n/messages.ts';
import { clickOn, renderForTest } from './render-for-test.tsx';
import {
  toggleWorldsTheme,
  WorldsPreferenceControls,
} from './WorldsPreferenceControls.tsx';

let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  document.documentElement.className = '';
  document.documentElement.style.colorScheme = '';
  window.localStorage.clear();
});

describe('WorldsPreferenceControls', () => {
  it.each(WORLDS_LOCALES)(
    'marks %s as current and keeps the page in language links',
    (locale) => {
      const t = createWorldsTranslator(locale);
      const view = renderForTest(
        <WorldsPreferenceControls
          t={t}
          locale={locale}
          currentHref="/worlds/explore?booth=b2&lang=en"
        />
      );
      cleanup = view.unmount;
      expect(
        view.container.querySelector('nav')?.getAttribute('aria-label')
      ).toBe(t('common.language'));
      const links = [...view.container.querySelectorAll('a')];
      expect(links.map((link) => link.getAttribute('href'))).toEqual([
        '/worlds/explore?booth=b2&lang=en',
        '/worlds/explore?booth=b2&lang=vi',
      ]);
      expect(links.map((link) => link.getAttribute('lang'))).toEqual([
        'en',
        'vi',
      ]);
      expect(
        links
          .filter((link) => link.getAttribute('aria-current') === 'true')
          .map((link) => link.getAttribute('hreflang'))
      ).toEqual([locale]);
      const theme = view.container.querySelector('button');
      expect(theme?.type).toBe('button');
      expect(theme?.getAttribute('aria-label')).toBe(t('common.theme_toggle'));
      for (const icon of theme?.querySelectorAll('svg') ?? []) {
        expect(icon.getAttribute('aria-hidden')).toBe('true');
      }
    }
  );

  it('alternates the theme and remembers each choice', () => {
    const view = renderForTest(
      <WorldsPreferenceControls
        t={createWorldsTranslator('en')}
        locale="en"
        currentHref="/worlds"
      />
    );
    cleanup = view.unmount;
    const root = document.documentElement;
    for (const expected of ['dark', 'light'] as const) {
      clickOn(view.container.querySelector('button'));
      expect(root.classList.contains(expected)).toBe(true);
      expect(root.style.colorScheme).toBe(expected);
      expect(window.localStorage.getItem('theme')).toBe(expected);
    }
  });

  it('still applies the theme when storage is unavailable', () => {
    const root = document.createElement('div');
    const original = window.localStorage.setItem;
    window.localStorage.setItem = () => {
      throw new Error('blocked');
    };
    try {
      expect(toggleWorldsTheme(root)).toBe('dark');
      expect(root.classList.contains('dark')).toBe(true);
    } finally {
      window.localStorage.setItem = original;
    }
  });
});
