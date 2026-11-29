// @vitest-environment happy-dom
import { act, useRef, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WORLDS_LOCALES, type WorldsLocale } from '../../i18n/messages.ts';
import {
  buttonNamed,
  clickOn,
  pressKey,
  renderForTest,
  settle,
  typeInto,
} from '../shell/render-for-test.tsx';
import { LabsMindImportDialog } from './LabsMindImportDialog.tsx';
import { labsCopy } from './surface-copy.ts';

const boards = [
  { id: 'b1', title: 'Hall' },
  { id: 'b2', title: 'Vendors' },
];

let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
});

type Options = {
  locale?: WorldsLocale;
  startOpen?: boolean;
  initialBoardId?: string;
  onImport?: (boardId: string) => Promise<void>;
};

function Harness({
  locale = 'en',
  startOpen = false,
  initialBoardId,
  onImport = async () => {},
}: Options) {
  const [open, setOpen] = useState(startOpen);
  const fallback = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={fallback} type="button" onClick={() => setOpen(true)}>
        opener
      </button>
      <LabsMindImportDialog
        copy={labsCopy[locale]}
        open={open}
        onOpenChange={setOpen}
        boards={boards}
        initialBoardId={initialBoardId}
        onImport={onImport}
        returnFocusRef={fallback}
      />
    </>
  );
}

async function open(options: Options = {}) {
  const view = renderForTest(<Harness {...options} />);
  cleanup = view.unmount;
  const opener = buttonNamed(view.container, 'opener') as HTMLButtonElement;
  if (!options.startOpen) {
    opener.focus();
    clickOn(opener);
  }
  await settle();
  return opener;
}

const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const confirm = () =>
  dialog()?.querySelector<HTMLButtonElement>('button[type="submit"]');
const search = () =>
  dialog()?.querySelector('input[type="search"]') as HTMLInputElement;

describe('LabsMindImportDialog', () => {
  it.each(WORLDS_LOCALES)(
    'names the %s dialog and translates its close button',
    async (locale) => {
      const copy = labsCopy[locale];
      await open({ locale });
      const labelId = dialog()?.getAttribute('aria-labelledby') ?? '';
      expect(document.getElementById(labelId)?.textContent).toBe(
        copy.importTitle
      );
      expect(buttonNamed(dialog()!, copy.close)).toBeDefined();
      expect(dialog()?.querySelector('label')?.textContent).toBe(
        copy.importSearchLabel
      );
    }
  );

  it('closes on Escape and returns focus to the opener', async () => {
    const opener = await open();
    expect(dialog()?.contains(document.activeElement)).toBe(true);
    pressKey(document.activeElement ?? document.body, 'Escape');
    await settle();
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('falls back to the given control when a link opened it', async () => {
    const opener = await open({ startOpen: true });
    clickOn(buttonNamed(dialog()!, 'Close'));
    await settle();
    expect(document.activeElement).toBe(opener);
  });

  it('will not import a board the search has hidden', async () => {
    const onImport = vi.fn(async () => {});
    await open({ initialBoardId: 'b2', onImport });
    expect(confirm()?.disabled).toBe(false);
    typeInto(search(), 'hall');
    expect(confirm()?.disabled).toBe(true);
    typeInto(search(), 'zzz');
    expect(dialog()?.querySelector('[role="status"]')?.textContent).toBe(
      labsCopy.en.importNoMatches
    );
    typeInto(search(), '');
    await act(async () => confirm()?.click());
    await settle();
    expect(onImport).toHaveBeenCalledExactlyOnceWith('b2');
    expect(dialog()).toBeNull();
  });

  it('stays open with a retryable error when the import fails', async () => {
    await open({
      initialBoardId: 'b1',
      onImport: () => Promise.reject(new Error('offline')),
    });
    await act(async () => confirm()?.click());
    expect(dialog()?.querySelector('[role="alert"]')?.textContent).toBe(
      labsCopy.en.importFailed
    );
    expect(confirm()?.disabled).toBe(false);
  });
});
