// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWorldsTranslator, WORLDS_LOCALES } from '../../i18n/messages.ts';
import {
  buttonNamed,
  clickOn,
  pressKey,
  renderForTest,
} from '../shell/render-for-test.tsx';
import { ExploreBoothDrawer } from './ExploreBoothDrawer.tsx';
import { HALL_BOOTHS } from './explore-model.ts';

const [first, second] = HALL_BOOTHS;
if (!first || !second) throw new Error('the hall has booths');

let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
});

function drawer(
  props: Partial<Parameters<typeof ExploreBoothDrawer>[0]> = {},
  locale: (typeof WORLDS_LOCALES)[number] = 'en'
) {
  const onClose = vi.fn();
  const base = {
    t: createWorldsTranslator(locale),
    locale,
    booth: first!,
    onClose,
    ...props,
  };
  const view = renderForTest(<ExploreBoothDrawer {...base} />);
  cleanup = view.unmount;
  return { ...view, base, onClose };
}

const terms = (container: HTMLElement) =>
  [...container.querySelectorAll('dt')].map((term) => term.textContent);

describe('ExploreBoothDrawer', () => {
  it.each(WORLDS_LOCALES)(
    'names the %s panel and its icon-only close button',
    (locale) => {
      const t = createWorldsTranslator(locale);
      const { container } = drawer({}, locale);
      const panel = container.querySelector('section');
      const labelId = panel?.getAttribute('aria-labelledby') ?? '';
      expect(document.getElementById(labelId)?.textContent).toBe(
        t('explore.booth', { number: first.number })
      );
      expect(buttonNamed(container, t('common.close'))).toBeDefined();
      expect(terms(container)).toEqual([
        t('explore.drawer.position'),
        t('explore.drawer.size'),
        t('explore.drawer.area'),
        t('explore.drawer.heading'),
        t('explore.drawer.elevation'),
      ]);
    }
  );

  it('adds the distance only while the viewer is in the room', () => {
    const { container } = drawer({
      self: { x: first.object.x + 3, z: first.object.z + 4 },
    });
    expect(terms(container)).toContain('Distance from you');
    expect(container.textContent).toContain('5 m');
  });

  it('closes from the button and from Escape inside the panel', () => {
    const { container, onClose } = drawer();
    clickOn(buttonNamed(container, 'Close'));
    pressKey(container.querySelector('h2') as HTMLElement, 'Escape');
    expect(onClose).toHaveBeenCalledTimes(2);
    pressKey(document.body, 'Escape');
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('moves focus to the title for a new selection', () => {
    const { rerender, base } = drawer();
    const heading = () => document.getElementById('explore-booth-title');
    expect(document.activeElement).toBe(heading());
    (document.activeElement as HTMLElement).blur();
    rerender(<ExploreBoothDrawer {...base} booth={second} />);
    expect(document.activeElement).toBe(heading());
  });

  it('leaves focus alone when the viewer did not just select', () => {
    drawer({ autoFocus: false });
    expect(document.activeElement).toBe(document.body);
  });
});
