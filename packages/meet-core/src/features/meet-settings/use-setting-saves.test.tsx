// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { type ReactNode, useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../../../../apps/meet/messages/en.json';

const toast = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  dismiss: vi.fn(),
}));
vi.mock('@tuturuuu/ui/sonner', () => ({ toast }));

import type { SettingReason } from './setting-access';
import { meetingSettingValues, type SettingsPatch } from './setting-values';
import { SETTINGS_SAVED_TOAST, useSettingSaves } from './use-setting-saves';

const copy = messages.meet.settings;

beforeEach(() => vi.resetAllMocks());
afterEach(cleanup);

/** A store that saves when told to, like a slow room or API. */
function setup({
  reason = () => null,
}: { reason?: () => SettingReason | null } = {}) {
  const calls: {
    patch: SettingsPatch;
    finish: () => void;
    fail: (error?: unknown) => void;
  }[] = [];
  const client = new QueryClient();
  const hook = renderHook(
    () => {
      const [stored, setStored] = useState(() =>
        meetingSettingValues({ shareNotes: false }, 50)
      );
      const saves = useSettingSaves({
        id: 'meeting:a',
        values: stored,
        reason,
        canUndo: () => true,
        write: (patch) =>
          new Promise<void>((resolve, reject) => {
            calls.push({
              patch,
              finish: () => {
                setStored((current) => ({ ...current, ...patch }));
                resolve();
              },
              fail: (error = new Error('offline')) => reject(error),
            });
          }),
      });
      return { ...saves, stored };
    },
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>
          <NextIntlClientProvider locale="en" messages={messages}>
            {children}
          </NextIntlClientProvider>
        </QueryClientProvider>
      ),
    }
  );
  // React hears about queued saves on the next task.
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
  const save = (patch: SettingsPatch) =>
    act(async () => {
      hook.result.current.save(patch);
      await tick();
    });
  const settle = async (
    index: number,
    how: 'finish' | 'fail',
    error?: unknown
  ) =>
    act(async () => {
      if (how === 'finish') calls[index]?.finish();
      else calls[index]?.fail(error);
      await tick();
    });
  return { calls, hook, save, settle };
}

it('shows a change at once, then says it saved with Undo', async () => {
  const { calls, hook, save, settle } = setup();
  await save({ skipLobby: true });
  expect(hook.result.current.values?.skipLobby).toBe(true);
  expect(hook.result.current.stored.skipLobby).toBe(false);
  expect(toast.success).not.toHaveBeenCalled();
  await settle(0, 'finish');
  await waitFor(() => expect(toast.success).toHaveBeenCalledOnce());
  const [message, options] = toast.success.mock.calls[0] ?? [];
  expect(message).toBe(copy.saved);
  expect(options.action.label).toBe(copy.undo);

  await act(async () => options.action.onClick());
  expect(calls[1]?.patch).toEqual({ skipLobby: false });
  await settle(1, 'finish');
  expect(hook.result.current.values?.skipLobby).toBe(false);
  // An undone change offers no second Undo.
  await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(2));
  expect(toast.success.mock.calls[1]?.[1].action).toBeUndefined();
});

it('puts the old value back when a save fails and says so', async () => {
  const { hook, save, settle } = setup();
  await save({ micsLocked: true });
  expect(hook.result.current.values?.micsLocked).toBe(true);
  await settle(0, 'fail');
  await waitFor(() =>
    expect(hook.result.current.values?.micsLocked).toBe(false)
  );
  expect(toast.error).toHaveBeenCalledExactlyOnceWith(
    copy.save_failed,
    expect.anything()
  );
  expect(toast.success).not.toHaveBeenCalled();
});

it.each([
  ['a refusal', { status: 403 }, copy.refused],
  [
    'a plan limit',
    { status: 403, code: 'MEET_HOST_PLAN_REQUIRED' },
    copy.reasons.plan,
  ],
  ['anything else', { status: 500 }, copy.save_failed],
])('explains %s', async (_case, error, message) => {
  const { save, settle } = setup();
  await save({ micsLocked: true });
  await settle(0, 'fail', error);
  await waitFor(() =>
    expect(toast.error).toHaveBeenCalledWith(message, expect.anything())
  );
});

it('sends quick changes to different settings in order, one at a time', async () => {
  const { calls, hook, save, settle } = setup();
  await save({ micsLocked: true });
  await save({ camerasLocked: true });
  await save({ screensLocked: true });
  expect(hook.result.current.values).toMatchObject({
    micsLocked: true,
    camerasLocked: true,
    screensLocked: true,
  });
  expect(calls.map(({ patch }) => patch)).toEqual([{ micsLocked: true }]);
  await settle(0, 'finish');
  await settle(1, 'finish');
  await settle(2, 'finish');
  expect(calls.map(({ patch }) => patch)).toEqual([
    { micsLocked: true },
    { camerasLocked: true },
    { screensLocked: true },
  ]);
});

it('ends on the last of several quick changes to one setting', async () => {
  const { calls, hook, save, settle } = setup();
  await save({ advancedTools: 'showcase' });
  await save({ advancedTools: 'everyone' });
  await save({ advancedTools: 'hosts' });
  await save({ advancedTools: 'everyone' });
  expect(hook.result.current.values?.advancedTools).toBe('everyone');
  await settle(0, 'finish');
  // Values in between are never sent.
  await waitFor(() => expect(calls).toHaveLength(2));
  expect(calls[1]?.patch).toEqual({ advancedTools: 'everyone' });
  expect(hook.result.current.values?.advancedTools).toBe('everyone');
  await settle(1, 'finish');
  await waitFor(() =>
    expect(hook.result.current.stored.advancedTools).toBe('everyone')
  );
  expect(calls).toHaveLength(2);
});

it('keeps a later change when an earlier one fails', async () => {
  const { hook, save, settle } = setup();
  await save({ micsLocked: true });
  await save({ camerasLocked: true });
  await settle(0, 'fail');
  await waitFor(() =>
    expect(hook.result.current.values).toMatchObject({
      micsLocked: false,
      camerasLocked: true,
    })
  );
  await settle(1, 'finish');
  await waitFor(() =>
    expect(hook.result.current.stored.camerasLocked).toBe(true)
  );
});

it('never sends a change the person may not make, or no change at all', async () => {
  const refused = setup({ reason: () => 'host' });
  await refused.save({ micsLocked: true });
  expect(refused.calls).toHaveLength(0);
  expect(refused.hook.result.current.values?.micsLocked).toBe(false);
  cleanup();
  const same = setup();
  await same.save({ micsLocked: false });
  expect(same.calls).toHaveLength(0);
});

it('takes Undo away when settings close, before or after the save ends', async () => {
  const { calls, hook, save, settle } = setup();
  await save({ skipLobby: true });
  await settle(0, 'finish');
  await waitFor(() => expect(toast.success).toHaveBeenCalledOnce());
  await save({ micsLocked: true });
  expect(toast.dismiss).not.toHaveBeenCalledWith(SETTINGS_SAVED_TOAST);

  hook.unmount();
  expect(toast.dismiss).toHaveBeenCalledWith(SETTINGS_SAVED_TOAST);
  await settle(1, 'finish');
  await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(2));
  expect(calls[1]?.patch).toEqual({ micsLocked: true });
  expect(toast.success.mock.calls[1]?.[0]).toBe(copy.saved);
  expect(toast.success.mock.calls[1]?.[1].action).toBeUndefined();
});

it('leaves a setting alone on Undo when it has changed since', async () => {
  const { calls, save, settle } = setup();
  await save({ advancedTools: 'showcase' });
  await settle(0, 'finish');
  await waitFor(() => expect(toast.success).toHaveBeenCalledOnce());
  const undo = toast.success.mock.calls[0]?.[1].action.onClick;
  await save({ advancedTools: 'everyone' });
  await settle(1, 'finish');
  await act(async () => undo());
  expect(calls).toHaveLength(2);
});
