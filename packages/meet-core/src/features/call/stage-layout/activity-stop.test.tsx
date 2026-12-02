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
import {
  ActivityStopProvider,
  ActivityStopScope,
  type CloseForEveryone,
  useActivityStop,
  useActivityStopControl,
} from './activity-stop';
import { PaneCloseMenu } from './pane-close-menu';

const toastError = vi.hoisted(() => vi.fn());
vi.mock('@tuturuuu/ui/sonner', () => ({ toast: { error: toastError } }));

afterEach(() => {
  cleanup();
  toastError.mockReset();
});

const titles: Record<string, string> = {
  'tool:polls': 'Polls',
  'live:assessment': 'Assessment',
};

/** A pane header showing `active`, as the stage renders one. */
function Pane({ active }: { active: string }) {
  const control = useActivityStopControl(active, titles[active]!);
  return (
    <PaneCloseMenu
      title={titles[active]!}
      onClose={() => {}}
      onCloseForEveryone={() => {}}
      onStopAndClose={control.stopAndClose}
      stopping={control.stopping}
    />
  );
}

function Running({ stop }: { stop: () => Promise<unknown> }) {
  useActivityStop(true, stop);
  return null;
}

function deferred() {
  let resolve = () => {};
  let reject = (_error: Error) => {};
  const promise = new Promise<void>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function stage({
  close,
  active = 'tool:polls',
  pane = true,
  stop,
}: {
  close: CloseForEveryone;
  active?: string;
  pane?: boolean;
  stop: () => Promise<unknown>;
}) {
  return (
    <NextIntlClientProvider locale="en" messages={messages}>
      <ActivityStopProvider onCloseForEveryone={close}>
        {pane && <Pane active={active} />}
        <ActivityStopScope activityId="tool:polls">
          <Running stop={stop} />
        </ActivityStopScope>
      </ActivityStopProvider>
    </NextIntlClientProvider>
  );
}

const button = (title: string) =>
  screen.getByRole('button', { name: `Close ${title}` });

async function chooseStop(title: string) {
  fireEvent.keyDown(button(title), { key: 'Enter' });
  await act(async () => {
    fireEvent.click(
      screen.getByRole('menuitem', { name: 'Stop and close for everyone' })
    );
  });
}

it('closes the activity the stop was chosen for, even after the pane switches', async () => {
  const pending = deferred();
  const stop = vi.fn(() => pending.promise);
  const close = vi.fn(async () => true);
  const { rerender } = render(stage({ close, stop }));
  await chooseStop('Polls');

  rerender(stage({ close, stop, active: 'live:assessment' }));
  await act(async () => pending.resolve());
  expect(close).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledWith('tool:polls');
});

it('keeps a pending stop guarded when its pane remounts', async () => {
  const pending = deferred();
  const stop = vi.fn(() => pending.promise);
  const close = vi.fn(async () => true);
  const { rerender } = render(stage({ close, stop }));
  await chooseStop('Polls');

  rerender(stage({ close, stop, pane: false }));
  rerender(stage({ close, stop }));
  expect(button('Polls').hasAttribute('disabled')).toBe(true);
  fireEvent.keyDown(button('Polls'), { key: 'Enter' });
  expect(screen.queryByRole('menu')).toBeNull();

  await act(async () => pending.resolve());
  expect(stop).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
  expect(button('Polls').hasAttribute('disabled')).toBe(false);
});

it('closes with the room as it is when the stop ends', async () => {
  const pending = deferred();
  const stop = vi.fn(() => pending.promise);
  // During the cooldown the room declines; once it ends, it accepts.
  const cooling = vi.fn(async () => false);
  const ready = vi.fn(async () => true);
  const { rerender } = render(stage({ close: cooling, stop }));
  await chooseStop('Polls');

  rerender(stage({ close: ready, stop }));
  await act(async () => pending.resolve());
  expect(ready).toHaveBeenCalledOnce();
  expect(cooling).not.toHaveBeenCalled();
  expect(toastError).not.toHaveBeenCalled();
});

it('keeps the activity open and says so when stopping fails', async () => {
  const pending = deferred();
  const close = vi.fn(async () => true);
  render(stage({ close, stop: () => pending.promise }));
  await chooseStop('Polls');
  await act(async () => pending.reject(new Error('offline')));
  expect(close).not.toHaveBeenCalled();
  expect(toastError).toHaveBeenCalledWith(
    'Couldn’t stop Polls. It is still open.'
  );
});

it('says so when the room declines the close after a stop', async () => {
  render(stage({ close: async () => false, stop: async () => {} }));
  await chooseStop('Polls');
  expect(toastError).toHaveBeenCalledWith(
    'Couldn’t close Polls for everyone. Try again in a moment.'
  );
});

it('closes nothing and says nothing when the stage leaves during a stop', async () => {
  const pending = deferred();
  const close = vi.fn(async () => true);
  const { unmount } = render(stage({ close, stop: () => pending.promise }));
  await chooseStop('Polls');
  unmount();
  await act(async () => pending.resolve());
  expect(close).not.toHaveBeenCalled();
  expect(toastError).not.toHaveBeenCalled();
});

it('reports nothing when a stop fails after the stage has left', async () => {
  const pending = deferred();
  const close = vi.fn(async () => true);
  const { unmount } = render(stage({ close, stop: () => pending.promise }));
  await chooseStop('Polls');
  unmount();
  await act(async () => pending.reject(new Error('offline')));
  expect(close).not.toHaveBeenCalled();
  expect(toastError).not.toHaveBeenCalled();
});
