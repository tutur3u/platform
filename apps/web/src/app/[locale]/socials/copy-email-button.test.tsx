// @vitest-environment jsdom
import { act, startTransition } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const toast = vi.hoisted(() => ({
  success: vi.fn(),
  info: vi.fn(),
  error: vi.fn(),
}));

vi.mock('@tuturuuu/ui/sonner', () => ({ toast }));

import { CopyEmailButton } from './copy-email-button';

const EMAIL = 'phucvo@tuturuuu.com';
const LABELS = {
  copy: 'Copy email address',
  copied: 'Email address copied',
  selected: 'Email selected. Press Ctrl+C or Cmd+C to copy.',
};

let container: HTMLDivElement;
let root: Root;
let mounted: boolean;

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function stubClipboard(clipboard: Partial<Clipboard> | undefined) {
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: clipboard,
  });
}

function render() {
  act(() => {
    root.render(
      <>
        <a id="socials-ceo-email" href={`mailto:${EMAIL}`}>
          {EMAIL}
        </a>
        <CopyEmailButton
          email={EMAIL}
          labels={LABELS}
          targetId="socials-ceo-email"
        />
      </>
    );
  });
  mounted = true;
}

function unmount() {
  act(() => root.unmount());
  mounted = false;
}

function button() {
  const element = container.querySelector('button');
  if (!element) throw new Error('Copy button is not rendered');
  return element;
}

beforeEach(() => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  if (mounted) unmount();
  container.remove();
  window.getSelection()?.removeAllRanges();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('CopyEmailButton', () => {
  it('ignores a clipboard write that resolves after unmount', async () => {
    const write = deferred();
    const writeText = vi.fn(() => write.promise);
    stubClipboard({ writeText });
    render();

    act(() => button().click());
    expect(writeText).toHaveBeenCalledWith(EMAIL);
    unmount();

    await act(async () => {
      write.resolve();
      await write.promise;
    });

    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.info).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('ignores a clipboard write that resolves as a transition removes the button', async () => {
    const write = deferred();
    const writeText = vi.fn(() => write.promise);
    stubClipboard({ writeText });
    render();

    act(() => button().click());
    expect(writeText).toHaveBeenCalledWith(EMAIL);

    // Outside act, so React commits the removal on its own schedule and the
    // write settles the moment the button leaves the DOM.
    const flags = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    flags.IS_REACT_ACT_ENVIRONMENT = false;
    let observer: MutationObserver | undefined;
    try {
      const removed = new Promise<void>((resolve) => {
        observer = new MutationObserver(() => {
          if (container.querySelector('button')) return;
          write.resolve();
          resolve();
        });
        observer.observe(container, { childList: true, subtree: true });
      });
      startTransition(() => root.render(null));
      await removed;
      await write.promise;
      await Promise.resolve();
    } finally {
      observer?.disconnect();
      flags.IS_REACT_ACT_ENVIRONMENT = true;
    }

    expect(toast.success).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('confirms a copy and clears the reset timer on unmount', async () => {
    stubClipboard({ writeText: vi.fn(() => Promise.resolve()) });
    render();

    await act(async () => {
      button().click();
    });

    expect(toast.success).toHaveBeenCalledWith(LABELS.copied);
    expect(button().getAttribute('aria-label')).toBe(LABELS.copied);
    expect(vi.getTimerCount()).toBe(1);

    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('selects the visible address when the clipboard API is missing', async () => {
    stubClipboard(undefined);
    render();

    await act(async () => {
      button().click();
    });

    expect(window.getSelection()?.toString()).toBe(EMAIL);
    expect(toast.info).toHaveBeenCalledWith(LABELS.selected);
    expect(toast.success).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('selects the visible address when the clipboard refuses the write', async () => {
    stubClipboard({
      writeText: vi.fn(() => Promise.reject(new Error('NotAllowedError'))),
    });
    render();

    await act(async () => {
      button().click();
    });

    expect(window.getSelection()?.toString()).toBe(EMAIL);
    expect(toast.info).toHaveBeenCalledWith(LABELS.selected);
    expect(toast.success).not.toHaveBeenCalled();
  });
});
