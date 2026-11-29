// @vitest-environment happy-dom
import { edufestHall } from '@tuturuuu/worlds/edufest-hall';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WORLDS_LOCALES } from '../../i18n/messages.ts';
import {
  buttonNamed,
  clickOn,
  descriptionOf,
  renderForTest,
  settle,
} from '../shell/render-for-test.tsx';
import { StudioConflictBanner } from './StudioConflictBanner.tsx';
import type { StudioSaveResult } from './studio-state.ts';
import { fill, studioCopy } from './surface-copy.ts';
import { WorldsStudioView } from './WorldsStudioView.tsx';

let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
});

function render(node: Parameters<typeof renderForTest>[0]) {
  const view = renderForTest(node);
  cleanup = view.unmount;
  return view.container;
}

describe('StudioConflictBanner', () => {
  it.each(WORLDS_LOCALES)(
    'alerts in %s and describes its recovery button',
    (locale) => {
      const copy = studioCopy[locale];
      const onLoadLatest = vi.fn();
      const container = render(
        <StudioConflictBanner
          copy={copy}
          revision={9}
          onLoadLatest={onLoadLatest}
        />
      );
      const message = fill(copy.stale, { revision: 9 });
      expect(container.querySelector('[role="alert"]')?.textContent).toContain(
        message
      );
      const action = buttonNamed(container, copy.loadLatest);
      expect(action?.type).toBe('button');
      expect(descriptionOf(action)).toBe(message);
      clickOn(action);
      expect(onLoadLatest).toHaveBeenCalledOnce();
    }
  );

  it('moves focus from a stale save to recovery, then to the form', async () => {
    const stale: StudioSaveResult = {
      status: 'stale',
      draft: { revision: 8, world: edufestHall },
    };
    const container = render(
      <WorldsStudioView
        wsId="ws"
        initialDraft={{ revision: 7, world: edufestHall }}
        onSaveDraft={async () => stale}
        generation={{ status: 'idle' }}
        onGenerate={() => {}}
        onApplyPreview={async () => stale}
        onDiscardPreview={() => {}}
      />
    );
    const save = buttonNamed(container, studioCopy.en.save);
    save?.focus();
    await act(async () => save?.click());
    await settle();
    const recover = buttonNamed(container, studioCopy.en.loadLatest);
    // Browsers drop focus from the disabled Save button to the page.
    expect(document.activeElement).toBe(recover);

    clickOn(recover);
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(document.activeElement).toBe(container.querySelector('select'));
    expect(container.textContent).toContain('Draft r8');
  });
});
