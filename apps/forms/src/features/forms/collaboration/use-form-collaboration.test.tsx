import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useFormCollaboration } from './use-form-collaboration';

afterEach(() => vi.unstubAllGlobals());

it('joins once per saved form, exposes refusal and aborts a replacement join on unmount', async () => {
  const signals: AbortSignal[] = [];
  const mint = vi.fn<typeof fetch>().mockImplementation((_url, init) => {
    signals.push(init!.signal!);
    return signals.length === 1
      ? Promise.resolve(Response.json({}, { status: 403 }))
      : new Promise<Response>(() => {});
  });
  vi.stubGlobal('fetch', mint);
  const currentUser = {
    id: 'editor',
    displayName: 'Editor',
    email: null,
    avatarUrl: null,
  };
  const { result, rerender, unmount } = renderHook(
    ({ id }: { id?: string }) =>
      useFormCollaboration({ formId: id, currentUser: { ...currentUser } }),
    { initialProps: { id: undefined as string | undefined } }
  );
  expect(mint).not.toHaveBeenCalled();
  await act(async () => rerender({ id: 'first' }));
  expect(result.current.isStopped).toBe(true);
  rerender({ id: 'first' });
  expect(mint).toHaveBeenCalledTimes(1);
  await act(async () => rerender({ id: 'second' }));
  expect(result.current.isStopped).toBe(false);
  unmount();
  expect(mint).toHaveBeenCalledTimes(2);
  expect(signals.every((signal) => signal.aborted)).toBe(true);
});
