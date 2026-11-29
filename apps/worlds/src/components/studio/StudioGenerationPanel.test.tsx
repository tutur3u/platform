// @vitest-environment happy-dom
import { edufestHall } from '@tuturuuu/worlds/edufest-hall';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WORLDS_LOCALES, type WorldsLocale } from '../../i18n/messages.ts';
import {
  buttonNamed,
  clickOn,
  descriptionOf,
  renderForTest,
  settle,
} from '../shell/render-for-test.tsx';
import { StudioAttachmentField } from './StudioAttachmentField.tsx';
import { StudioGenerationPanel } from './StudioGenerationPanel.tsx';
import {
  instructionLimit,
  type StudioGenerationState,
} from './studio-state.ts';
import { fill, studioCopy } from './surface-copy.ts';

let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
});

function panel(
  locale: WorldsLocale = 'en',
  initial: StudioGenerationState = { status: 'idle' }
) {
  const actions = {
    onGenerate: vi.fn(),
    onApplyPreview: vi.fn(),
    onDiscardPreview: vi.fn(),
  };
  const element = (state: StudioGenerationState) => (
    <StudioGenerationPanel
      copy={studioCopy[locale]}
      state={state}
      credits={{ remaining: 40, cost: 5 }}
      {...actions}
    />
  );
  const view = renderForTest(element(initial));
  cleanup = view.unmount;
  const prompt = () =>
    view.container.querySelector('textarea') as HTMLTextAreaElement;
  return {
    ...actions,
    container: view.container,
    prompt,
    update: (state: StudioGenerationState) => view.rerender(element(state)),
    type(value: string) {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        'value'
      )?.set;
      act(() => {
        setter?.call(prompt(), value);
        prompt().dispatchEvent(new Event('input', { bubbles: true }));
      });
    },
  };
}

const status = (container: HTMLElement) =>
  container.querySelector('[role="status"]');
const preview: StudioGenerationState = {
  status: 'preview',
  draft: edufestHall,
};

describe('StudioGenerationPanel', () => {
  it.each(WORLDS_LOCALES)(
    'ties the %s required-prompt error to the focused field',
    (locale) => {
      const copy = studioCopy[locale];
      const view = panel(locale);
      expect(view.container.querySelector('label')?.htmlFor).toBe(
        view.prompt().id
      );
      clickOn(buttonNamed(view.container, copy.generate));
      expect(view.onGenerate).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(view.prompt());
      expect(view.prompt().getAttribute('aria-invalid')).toBe('true');
      expect(descriptionOf(view.prompt())).toContain(copy.promptRequired);
      view.type('A hall');
      expect(view.prompt().hasAttribute('aria-invalid')).toBe(false);
      expect(descriptionOf(view.prompt())).toBe(
        fill(copy.creditsCost, { remaining: 40, cost: 5 })
      );
    }
  );

  it('blocks an over-long description', () => {
    const view = panel();
    view.type('a'.repeat(instructionLimit + 1));
    expect(buttonNamed(view.container, 'Generate draft')?.disabled).toBe(true);
    expect(descriptionOf(view.prompt())).toContain(String(instructionLimit));
  });

  it('announces progress and a ready preview in one region', () => {
    const view = panel();
    const region = status(view.container);
    view.type('  A hall  ');
    clickOn(buttonNamed(view.container, 'Generate draft'));
    expect(view.onGenerate).toHaveBeenCalledWith({
      instruction: 'A hall',
      attachment: null,
    });
    view.update({ status: 'running' });
    expect(status(view.container)).toBe(region);
    expect(region?.textContent).toBe(studioCopy.en.running);
    expect(view.prompt().disabled).toBe(true);
    view.update(preview);
    expect(region?.textContent).toBe(studioCopy.en.previewTitle);
    const card = view.container.querySelector('article');
    const titleId = card?.getAttribute('aria-labelledby') ?? '';
    expect(document.getElementById(titleId)?.textContent).toBe('Preview');
  });

  it.each(['Apply to draft', 'Discard'])(
    'keeps focus in the panel after "%s" removes the preview',
    (name) => {
      const view = panel('en', preview);
      const action = buttonNamed(view.container, name);
      clickOn(action);
      view.update({ status: 'idle' });
      expect(document.activeElement).toBe(view.container.querySelector('h2'));
      expect(
        view.onApplyPreview.mock.calls.length +
          view.onDiscardPreview.mock.calls.length
      ).toBe(1);
    }
  );

  it('does not steal focus the viewer moved elsewhere', () => {
    const view = panel('en', preview);
    clickOn(buttonNamed(view.container, 'Discard'));
    view.prompt().focus();
    view.update({ status: 'idle' });
    expect(document.activeElement).toBe(view.prompt());
  });
});

describe('StudioAttachmentField', () => {
  it('describes the file input and keeps focus after removal', async () => {
    const copy = studioCopy.en;
    const file = new File(['notes'], 'notes.md', { type: 'text/markdown' });
    const onChange = vi.fn();
    const element = (attached: boolean) => (
      <StudioAttachmentField
        copy={copy}
        value={attached ? { file, kind: 'file' } : null}
        disabled={false}
        onChange={onChange}
      />
    );
    const view = renderForTest(element(true));
    cleanup = view.unmount;
    const remove = buttonNamed(view.container, copy.attachmentRemove);
    expect(descriptionOf(remove)).toBe('notes.md');
    clickOn(remove);
    expect(onChange).toHaveBeenCalledWith(null);
    view.rerender(element(false));
    await settle();
    const input = view.container.querySelector('input');
    expect(document.activeElement).toBe(input);
    expect(descriptionOf(input)).toContain('PNG image or UTF-8 text');
  });
});
