// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WORLDS_LOCALES, type WorldsLocale } from '../../i18n/messages.ts';
import {
  buttonNamed,
  clickOn,
  renderForTest,
} from '../shell/render-for-test.tsx';
import { MindPatchCard, type MindPatchProposal } from './MindPatchCard.tsx';
import { mindCopy } from './surface-copy.ts';

let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
});

function card(
  state: MindPatchProposal['state'] = 'pending',
  locale: WorldsLocale = 'en'
) {
  const actions = { onApply: vi.fn(), onDiscard: vi.fn() };
  const element = (next: MindPatchProposal['state']) => (
    <MindPatchCard
      copy={mindCopy[locale]}
      patch={{
        id: 'p1',
        summary: 'Group vendors',
        additions: 2,
        removals: 1,
        state: next,
      }}
      {...actions}
    />
  );
  const view = renderForTest(element(state));
  cleanup = view.unmount;
  return {
    ...actions,
    container: view.container,
    article: () => view.container.querySelector('article') as HTMLElement,
    status: () => view.container.querySelector('[role="status"]'),
    update: (next: MindPatchProposal['state']) => view.rerender(element(next)),
  };
}

describe('MindPatchCard', () => {
  it.each(WORLDS_LOCALES)(
    'names the %s card and announces each outcome',
    (locale) => {
      const copy = mindCopy[locale];
      const view = card('pending', locale);
      const labelId = view.article().getAttribute('aria-labelledby') ?? '';
      expect(document.getElementById(labelId)?.textContent).toBe(
        'Group vendors'
      );
      const region = view.status();
      expect(region?.textContent).toBe('');
      view.update('applied');
      expect(view.status()).toBe(region);
      expect(region?.textContent).toBe(copy.patchApplied);
      view.update('discarded');
      expect(region?.textContent).toBe(copy.patchDiscarded);
    }
  );

  it('disables both actions while applying', () => {
    const view = card('applying');
    expect(view.article().getAttribute('aria-busy')).toBe('true');
    expect(buttonNamed(view.container, 'Applying…')?.disabled).toBe(true);
    expect(buttonNamed(view.container, 'Discard')?.disabled).toBe(true);
  });

  it('keeps focus on the card when applying removes the buttons', () => {
    const view = card();
    const apply = buttonNamed(view.container, 'Apply');
    clickOn(apply);
    expect(view.onApply).toHaveBeenCalledWith('p1');
    view.update('applying');
    view.update('applied');
    expect(view.container.querySelector('button')).toBeNull();
    expect(document.activeElement).toBe(view.article());
  });

  it('keeps focus on the card after discarding', () => {
    const view = card();
    clickOn(buttonNamed(view.container, 'Discard'));
    expect(view.onDiscard).toHaveBeenCalledWith('p1');
    view.update('discarded');
    expect(document.activeElement).toBe(view.article());
  });

  it('does not take focus for a change the viewer did not make', () => {
    const view = card();
    view.update('applied');
    expect(document.activeElement).toBe(document.body);
  });

  it('offers a retry after a failure', () => {
    const view = card('failed');
    expect(view.container.querySelector('[role="alert"]')?.textContent).toBe(
      mindCopy.en.patchFailed
    );
    clickOn(buttonNamed(view.container, 'Apply'));
    expect(view.onApply).toHaveBeenCalledWith('p1');
  });
});
