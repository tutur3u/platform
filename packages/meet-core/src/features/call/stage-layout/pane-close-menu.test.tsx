// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import { PaneCloseMenu } from './pane-close-menu';

const toastError = vi.hoisted(() => vi.fn());
vi.mock('@tuturuuu/ui/sonner', () => ({ toast: { error: toastError } }));

afterEach(() => {
  cleanup();
  toastError.mockReset();
});

function renderMenu(props: Partial<Parameters<typeof PaneCloseMenu>[0]>) {
  const onClose = vi.fn();
  const onCloseForEveryone = vi.fn();
  const view = (next: Partial<Parameters<typeof PaneCloseMenu>[0]>) => (
    <NextIntlClientProvider locale="en" messages={messages}>
      <PaneCloseMenu
        title="Polls"
        onClose={onClose}
        onCloseForEveryone={onCloseForEveryone}
        {...next}
      />
    </NextIntlClientProvider>
  );
  const { rerender } = render(view(props));
  return {
    onClose,
    onCloseForEveryone,
    rerender: (next: Partial<Parameters<typeof PaneCloseMenu>[0]>) =>
      rerender(view(next)),
  };
}

const closeButton = () => screen.getByRole('button', { name: 'Close Polls' });
const openMenu = () => fireEvent.keyDown(closeButton(), { key: 'Enter' });

it('asks how to close when others are in the room', () => {
  const { onCloseForEveryone } = renderMenu({});
  openMenu();
  expect(screen.getByRole('menuitem', { name: 'Close for me' })).toBeTruthy();
  expect(
    screen.queryByRole('menuitem', { name: 'Stop and close for everyone' })
  ).toBeNull();
  fireEvent.click(screen.getByRole('menuitem', { name: 'Close for everyone' }));
  expect(onCloseForEveryone).toHaveBeenCalledOnce();
  expect(screen.queryByRole('menu')).toBeNull();
});

it('offers Stop and close for everyone while something runs', () => {
  const onStopAndClose = vi.fn();
  renderMenu({ onStopAndClose });
  openMenu();
  expect(screen.getByRole('menuitem', { name: 'Close for me' })).toBeTruthy();
  expect(
    screen.getByRole('menuitem', { name: 'Close for everyone' })
  ).toBeTruthy();
  fireEvent.click(
    screen.getByRole('menuitem', { name: 'Stop and close for everyone' })
  );
  expect(onStopAndClose).toHaveBeenCalledOnce();
  expect(screen.queryByRole('menu')).toBeNull();
});

it('closes the menu once a choice is made', () => {
  const { onClose } = renderMenu({});
  openMenu();
  fireEvent.click(screen.getByRole('menuitem', { name: 'Close for me' }));
  expect(onClose).toHaveBeenCalledOnce();
  expect(screen.queryByRole('menu')).toBeNull();
});

it('takes no choice while a stop is pending, and stays shut after it ends', () => {
  const onStopAndClose = vi.fn();
  const { rerender } = renderMenu({ onStopAndClose, stopping: true });
  expect(closeButton().hasAttribute('disabled')).toBe(true);
  openMenu();
  expect(screen.queryByRole('menu')).toBeNull();
  rerender({ onStopAndClose, stopping: false });
  expect(closeButton().hasAttribute('disabled')).toBe(false);
  expect(screen.queryByRole('menu')).toBeNull();
});

it('says so when the room declines to close for everyone', async () => {
  renderMenu({ onCloseForEveryone: vi.fn(async () => false) });
  openMenu();
  await act(async () => {
    fireEvent.click(
      screen.getByRole('menuitem', { name: 'Close for everyone' })
    );
  });
  expect(toastError).toHaveBeenCalledWith(
    'Couldn’t close Polls for everyone. Try again in a moment.'
  );
});

it('closes for everyone at once, without asking, when alone', () => {
  const { onClose, onCloseForEveryone } = renderMenu({ solo: true });
  fireEvent.click(closeButton());
  expect(onCloseForEveryone).toHaveBeenCalledOnce();
  expect(onClose).not.toHaveBeenCalled();
  expect(screen.queryByRole('menu')).toBeNull();
});

it('stops what runs and closes without asking when alone', () => {
  const onStopAndClose = vi.fn();
  const { onCloseForEveryone } = renderMenu({ solo: true, onStopAndClose });
  fireEvent.click(closeButton());
  expect(onStopAndClose).toHaveBeenCalledOnce();
  expect(onCloseForEveryone).not.toHaveBeenCalled();
  expect(screen.queryByRole('menu')).toBeNull();
});

it('closes just for this person when alone without host controls', () => {
  const { onClose } = renderMenu({ solo: true, onCloseForEveryone: undefined });
  fireEvent.click(closeButton());
  expect(onClose).toHaveBeenCalledOnce();
});
