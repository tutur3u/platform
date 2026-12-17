// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { type ComponentProps, createElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MailThreadActionBar } from './mail-thread-action-bar';

vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('./mail-label-menu', () => ({
  MailLabelMenu: ({ placement }: { placement?: { open: boolean } }) =>
    placement
      ? placement.open
        ? createElement('p', null, 'label panel')
        : null
      : createElement('button', { 'aria-label': 'manage_labels' }),
}));
vi.mock('./mail-thread-preference-menu', () => ({
  MailThreadPreferenceMenu: ({ placement }: { placement?: object }) =>
    placement
      ? null
      : createElement('button', { 'aria-label': 'thread_preferences' }),
}));

let width = 0;
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(
    () => width
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const COMMANDS = [
  'archive',
  'reply',
  'reply_all',
  'forward',
  'mark_unread',
  'star',
  'manage_labels',
  'thread_preferences',
  'trash',
];

function bar(
  paneWidth: number,
  props: Partial<ComponentProps<typeof MailThreadActionBar>> = {}
) {
  width = paneWidth;
  const handlers = {
    onArchive: vi.fn(),
    onBack: vi.fn(),
    onForward: vi.fn(),
    onRead: vi.fn(),
    onReply: vi.fn(),
    onReplyAll: vi.fn(),
    onRestore: vi.fn(),
    onStar: vi.fn(),
    onTrash: vi.fn(),
  };
  render(
    createElement(MailThreadActionBar, {
      actionPending: false,
      hasHtml: true,
      isDraft: false,
      organize: {
        mailboxId: 'box',
        onChanged: async () => {},
        threadId: 'thread',
        workspaceId: 'ws',
      },
      starred: false,
      unread: false,
      ...handlers,
      ...props,
    })
  );
  return handlers;
}

const openMore = () =>
  fireEvent.keyDown(screen.getByRole('button', { name: 'more_actions' }), {
    key: 'Enter',
  });

it.each([320, 390, 480, 820, 1200])(
  'gives every command one home at %ipx',
  async (paneWidth) => {
    bar(paneWidth);
    const onBar = COMMANDS.filter((name) =>
      screen.queryByRole('button', { name })
    );
    expect(onBar).toEqual(
      expect.arrayContaining(['archive', 'reply', 'trash'])
    );
    openMore();
    const menu = await screen.findByRole('menu');
    const inMenu = COMMANDS.filter((name) =>
      within(menu).queryByRole('menuitem', { name })
    );
    expect([...onBar, ...inMenu].sort()).toEqual([...COMMANDS].sort());
  }
);

it('runs a command from the bar and from More', async () => {
  const handlers = bar(320);
  fireEvent.click(screen.getByRole('button', { name: 'archive' }));
  expect(handlers.onArchive).toHaveBeenCalledOnce();
  openMore();
  fireEvent.click(await screen.findByRole('menuitem', { name: 'star' }));
  expect(handlers.onStar).toHaveBeenCalledOnce();
});

it('opens the label panel from More', async () => {
  bar(390);
  openMore();
  fireEvent.click(
    await screen.findByRole('menuitem', { name: 'manage_labels' })
  );
  expect(await screen.findByText('label panel')).toBeTruthy();
});

it('offers Restore for archived mail and no Delete in Trash', () => {
  const handlers = bar(1200, { canRestore: true, canTrash: false });
  expect(screen.queryByRole('button', { name: 'archive' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'trash' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'restore' }));
  expect(handlers.onRestore).toHaveBeenCalledOnce();
});

it.each([
  ['archive', 'E'],
  ['reply', 'R'],
  ['trash', '#'],
])('names the key for %s', async (name, key) => {
  bar(1200);
  const button = screen.getByRole('button', { name });
  expect(button.getAttribute('aria-keyshortcuts')).toBe(key);
  fireEvent.focus(button);
  expect((await screen.findByRole('tooltip')).textContent).toContain(key);
});

it('keeps replies available while a change is saving', () => {
  bar(1200, { actionPending: true });
  const disabled = (name: string) =>
    (screen.getByRole('button', { name }) as HTMLButtonElement).disabled;
  expect(disabled('archive')).toBe(true);
  expect(disabled('star')).toBe(true);
  expect(disabled('reply')).toBe(false);
});

it('keeps an extra action mounted at every width', () => {
  for (const paneWidth of [320, 1200]) {
    bar(paneWidth, { spamAction: createElement('p', null, 'spam slot') });
    expect(screen.getByText('spam slot')).toBeTruthy();
    cleanup();
  }
});

it('names every icon for a pointer and a screen reader', async () => {
  bar(700);
  const toolbar = screen.getByRole('toolbar', { name: 'message_actions' });
  for (const button of within(toolbar).getAllByRole('button')) {
    // The label menus are stubbed here and use the same icon button.
    if (['manage_labels', 'thread_preferences'].includes(button.ariaLabel!))
      continue;
    const name = button.getAttribute('aria-label')!;
    expect(name).toBeTruthy();
    fireEvent.focus(button);
    expect((await screen.findByRole('tooltip')).textContent).toContain(name);
    fireEvent.blur(button);
  }
});

it('fades text out behind the bar without taking clicks above it', () => {
  bar(390);
  const fade = document.querySelector('[data-mail-bar-fade]')!;
  expect(fade.getAttribute('aria-hidden')).toBe('true');
  expect(fade.className).toContain('from-background');
  expect(fade.parentElement!.className).toContain('pointer-events-none');
});

it('gives every bar button the height the bar sets for touch', () => {
  bar(390);
  const toolbar = screen.getByRole('toolbar', { name: 'message_actions' });
  for (const button of within(toolbar).getAllByRole('button')) {
    // FloatingBar sizes a control by these two attributes.
    expect(['button', 'tooltip-trigger'], button.ariaLabel!).toContain(
      button.dataset.slot
    );
    expect(button.dataset.size).toBeTruthy();
  }
});

it('keeps notices above the bar', () => {
  bar(390);
  // floating-surface.css raises the toaster while this marker is on the page.
  expect(
    screen.getByRole('toolbar').closest('[data-toasts-above]')
  ).toBeTruthy();
});
