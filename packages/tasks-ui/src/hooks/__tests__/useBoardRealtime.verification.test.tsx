/**
 * @vitest-environment jsdom
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import { resetRealtimeChallengeGate } from '@tuturuuu/internal-api/realtime';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useBoardRealtime } from '../useBoardRealtime';

// The real channel and its challenge gate; only the ticket request and the
// socket are fakes.
const { api, toastMock } = vi.hoisted(() => ({
  api: { json: vi.fn() },
  toastMock: vi.fn(),
}));

vi.mock('../../../../internal-api/src/client', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getInternalApiClient: () => api,
}));
vi.mock('@tuturuuu/utils/constants', () => ({ DEV_MODE: false }));
vi.mock('@tuturuuu/ui/hooks/use-toast', () => ({ toast: toastMock }));
const translate = (key: string) => key;
vi.mock('next-intl', () => ({ useTranslations: () => translate }));

class FakeSocket extends EventTarget {
  static readonly OPEN = 1;
  readyState = 1;
  send = vi.fn();
  close = vi.fn();
  constructor() {
    super();
    queueMicrotask(() => this.dispatchEvent(new Event('open')));
  }
}

const refusal = () =>
  Object.assign(new Error('Verification required'), {
    status: 403,
    code: 'ABUSE_CHALLENGE_REQUIRED',
  });
const ticket = {
  endpoint: 'wss://realtime.example/channels',
  token: 'signed',
  user: { id: 'user-1', user_metadata: {} },
};
const settle = () =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });

const queryClient = new QueryClient();
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
);

beforeEach(() => {
  vi.useFakeTimers();
  api.json.mockReset();
  toastMock.mockReset();
  vi.stubGlobal('WebSocket', FakeSocket);
  vi.stubGlobal('BroadcastChannel', undefined);
});
afterEach(() => {
  resetRealtimeChallengeGate();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('asks for the check when the join is refused and syncs again once solved', async () => {
  api.json.mockRejectedValueOnce(refusal()).mockResolvedValue(ticket);
  const { result } = renderHook(() => useBoardRealtime('board-1'), { wrapper });
  await settle();
  expect(result.current.verification).toBe('required');
  expect(result.current.isDegraded).toBe(true);
  // The notice explains it, so no generic connection toast.
  expect(toastMock).not.toHaveBeenCalled();

  act(() => result.current.verify('solved'));
  await settle();
  expect(api.json).toHaveBeenCalledTimes(2);
  expect(api.json.mock.lastCall?.[1].headers).toMatchObject({
    'x-tuturuuu-turnstile-token': 'solved',
  });
  expect(result.current.verification).toBeNull();
  expect(result.current.isDegraded).toBe(false);
});

it('offers a fresh check when the solved token is refused', async () => {
  api.json.mockRejectedValue(refusal());
  const { result } = renderHook(() => useBoardRealtime('board-1'), { wrapper });
  await settle();
  act(() => result.current.verify('stale'));
  // The used check goes away first, so the next one starts clean.
  expect(result.current.verification).toBeNull();
  await settle();
  expect(api.json).toHaveBeenCalledTimes(2);
  expect(result.current.verification).toBe('required');
});

it('keeps the toast and asks for no check on other failures', async () => {
  api.json.mockRejectedValue(
    Object.assign(new Error('Unavailable'), { status: 503 })
  );
  const { result } = renderHook(() => useBoardRealtime('board-1'), { wrapper });
  await settle();
  expect(result.current.verification).toBeNull();
  expect(toastMock).toHaveBeenCalledOnce();
});

it('clears the request when the board stops syncing', async () => {
  api.json.mockRejectedValue(refusal());
  const { result, rerender } = renderHook(
    ({ enabled }) => useBoardRealtime('board-1', { enabled }),
    { initialProps: { enabled: true }, wrapper }
  );
  await settle();
  expect(result.current.verification).toBe('required');
  rerender({ enabled: false });
  expect(result.current.verification).toBeNull();
});
