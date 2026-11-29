// @vitest-environment happy-dom
import { act, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WORLDS_LOCALES, type WorldsLocale } from '../../i18n/messages.ts';
import {
  buttonNamed,
  clickOn,
  descriptionOf,
  pressKey,
  renderForTest,
  settle,
  typeInto,
} from '../shell/render-for-test.tsx';
import type { CreateBoardInput } from './MindCreateBoardDialog.tsx';
import { mindCopy } from './surface-copy.ts';
import { WorldsMindLibraryView } from './WorldsMindLibraryView.tsx';

let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
});

type Create = (input: CreateBoardInput) => Promise<void>;

/** The library whose empty-state button disappears once a board exists. */
function Library({
  locale,
  onCreate,
}: {
  locale: WorldsLocale;
  onCreate: Create;
}) {
  const [titles, setTitles] = useState<string[]>([]);
  return (
    <WorldsMindLibraryView
      wsId="ws"
      locale={locale}
      state={{
        status: 'ready',
        boards: titles.map((title) => ({ id: title, title })),
      }}
      onCreateBoard={async (input) => {
        await onCreate(input);
        setTitles([input.title]);
      }}
    />
  );
}

async function openFromEmptyState(
  locale: WorldsLocale = 'en',
  onCreate: Create = async () => {}
) {
  const view = renderForTest(<Library locale={locale} onCreate={onCreate} />);
  cleanup = view.unmount;
  const [header, empty] = [...view.container.querySelectorAll('button')];
  empty?.focus();
  clickOn(empty);
  await settle();
  return { header, empty, container: view.container };
}

const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const title = () => dialog()?.querySelector('input') as HTMLInputElement;
const submit = async () => {
  await act(async () =>
    dialog()?.querySelector<HTMLButtonElement>('[type="submit"]')?.click()
  );
  await settle();
};

describe('MindCreateBoardDialog', () => {
  it.each(WORLDS_LOCALES)(
    'labels the %s dialog, fields and close button',
    async (locale) => {
      const copy = mindCopy[locale];
      await openFromEmptyState(locale);
      const labelId = dialog()?.getAttribute('aria-labelledby') ?? '';
      expect(document.getElementById(labelId)?.textContent).toBe(
        copy.createTitle
      );
      expect(descriptionOf(dialog())).toBe(copy.createDescription);
      expect(
        [...(dialog()?.querySelectorAll('label') ?? [])].map(
          (label) => label.textContent
        )
      ).toEqual([copy.titleLabel, copy.descriptionLabel]);
      expect(document.activeElement).toBe(title());
      expect(buttonNamed(dialog()!, copy.close)).toBeDefined();
    }
  );

  it('returns focus to the opener after Escape', async () => {
    const { empty } = await openFromEmptyState();
    pressKey(title(), 'Escape');
    await settle();
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(empty);
  });

  it('focuses and describes the title when it is missing', async () => {
    const onCreate = vi.fn(async () => {});
    await openFromEmptyState('en', onCreate);
    dialog()?.querySelector('textarea')?.focus();
    await submit();
    expect(onCreate).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(title());
    expect(title().getAttribute('aria-required')).toBe('true');
    expect(title().getAttribute('aria-invalid')).toBe('true');
    expect(descriptionOf(title())).toBe(mindCopy.en.titleRequired);
  });

  it('keeps input and reports a failed create without blaming the title', async () => {
    await openFromEmptyState('en', () => Promise.reject(new Error('offline')));
    typeInto(title(), 'Roadmap');
    await submit();
    expect(dialog()?.querySelector('[role="alert"]')?.textContent).toBe(
      mindCopy.en.createFailed
    );
    expect(title().value).toBe('Roadmap');
    expect(title().hasAttribute('aria-invalid')).toBe(false);
    expect(title().hasAttribute('aria-describedby')).toBe(false);
  });

  it('focuses New board when the opener is gone after creating', async () => {
    const { header, empty } = await openFromEmptyState();
    typeInto(title(), 'Roadmap');
    await submit();
    expect(dialog()).toBeNull();
    expect(empty?.isConnected).toBe(false);
    expect(document.activeElement).toBe(header);
  });
});
