// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import {
  setup,
  view,
} from '../../../../../realtime/src/meet/room-quiz-arena.fixtures';
import { setArenaAnnouncement } from './quiz-arena-announcement';
import { useCallQuizArena } from './quiz-arena-client';

const json = vi.hoisted(() => vi.fn());
vi.mock('@tuturuuu/internal-api/client', () => ({
  encodePathSegment: (value: string) => value,
  getInternalApiClient: () => ({ json }),
  resolveOwnAppApiPath: (_app: string, path: string) => path,
}));

afterEach(() => {
  cleanup();
  json.mockReset();
});

it('reads again when the room announces a change during the first read', async () => {
  const full = view(
    setup({ answerMode: 'all_answer', playMode: 'individual' }),
    1
  );
  let answer = (_value: unknown) => {};
  json.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        answer = resolve;
      })
  );
  json.mockResolvedValue(full);
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(
    () => useCallQuizArena('meeting', 'self', true, true),
    { wrapper }
  );
  await waitFor(() => expect(json).toHaveBeenCalledTimes(1));

  // The tile opens while the first read is still on the wire, and the
  // jittered refresh (up to 750 ms) fires before that read returns.
  setArenaAnnouncement('meeting', true);
  await new Promise((done) => setTimeout(done, 800));
  expect(json).toHaveBeenCalledTimes(1);
  answer(full);
  await waitFor(() => expect(result.current.data).toBeDefined());
  await waitFor(() => expect(json).toHaveBeenCalledTimes(2));
});
