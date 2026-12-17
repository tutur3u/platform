// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MailThreadActionBar } from './mail-thread-action-bar';

vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@tuturuuu/internal-api', () => ({
  bulkUpdateMailThreads: vi.fn(),
  getMailOrganization: vi.fn(async () => ({ labels: [] })),
  suggestMailLabels: vi.fn(),
}));

let width = 390;
let resize: () => void = () => {};
beforeEach(() => {
  width = 390;
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(
    () => width
  );
  const callbacks = new Set<(entries: []) => void>();
  resize = () => {
    for (const callback of callbacks) callback([]);
  };
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private callback: (entries: []) => void) {}
      observe() {
        callbacks.add(this.callback);
      }
      unobserve() {}
      disconnect() {
        callbacks.delete(this.callback);
      }
    }
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function openBar() {
  render(
    createElement(
      QueryClientProvider,
      { client: new QueryClient() },
      createElement(MailThreadActionBar, {
        actionPending: false,
        hasHtml: false,
        isDraft: false,
        onArchive: vi.fn(),
        onBack: vi.fn(),
        onForward: vi.fn(),
        onRead: vi.fn(),
        onReply: vi.fn(),
        onReplyAll: vi.fn(),
        onStar: vi.fn(),
        onTrash: vi.fn(),
        organize: {
          mailboxId: 'box',
          onChanged: async () => {},
          threadId: 'thread',
          workspaceId: 'ws',
        },
        starred: false,
        unread: false,
      })
    )
  );
}

const more = () => screen.getByRole('button', { name: 'more_actions' });

async function openPanel(command: string) {
  fireEvent.keyDown(more(), { key: 'Enter' });
  fireEvent.click(await screen.findByRole('menuitem', { name: command }));
  return screen.findByRole('dialog');
}

it.each(['manage_labels', 'thread_preferences'])(
  'returns the focus to More when Escape closes %s',
  async (command) => {
    openBar();
    const panel = await openPanel(command);
    await waitFor(() =>
      expect(panel.contains(document.activeElement)).toBe(true)
    );
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(more()));
  }
);

it('does not reopen a panel after the bar grew and shrank', async () => {
  openBar();
  await openPanel('manage_labels');
  width = 1200;
  act(resize);
  await waitFor(() =>
    expect(
      screen.getByRole('button', { hidden: true, name: 'manage_labels' })
    ).toBeTruthy()
  );
  width = 390;
  act(resize);
  await act(async () => {});
  expect(screen.queryByRole('dialog')).toBeNull();
});
