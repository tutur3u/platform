// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import {
  TimeBlockingProvider,
  useTimeBlocking,
} from './time-blocking-provider';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock('@tuturuuu/internal-api', () => ({
  getMeetPlanSnapshot: vi.fn(),
  replaceMeetAvailability: vi.fn(),
}));

const plan = {
  id: 'plan',
  dates: ['2026-12-03'],
  start_time: '09:00:00+00',
  end_time: '17:00:00+00',
};
const user = { id: 'viewer', display_name: 'Viewer' };

let context: ReturnType<typeof useTimeBlocking>;
function Probe() {
  context = useTimeBlocking();
  return null;
}

function Wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={new QueryClient()}>
      <TimeBlockingProvider
        platformUser={user as never}
        plan={plan as never}
        users={[user as never]}
        timeblocks={[]}
      >
        {children}
      </TimeBlockingProvider>
    </QueryClientProvider>
  );
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('starts the next stroke at its own cell after an unfinished stroke is cancelled', () => {
  render(<Probe />, { wrapper: Wrapper });
  const first = new Date('2026-12-03T09:00:00Z');
  const next = new Date('2026-12-03T14:00:00Z');

  act(() => context.edit({ mode: 'add', date: first }));
  expect(context.editing.startDate).toEqual(first);

  act(() => context.cancelEditing());
  expect(context.editing.enabled).toBe(false);

  act(() => context.edit({ mode: 'remove', date: next }));
  expect(context.editing).toMatchObject({
    enabled: true,
    mode: 'remove',
    startDate: next,
  });
});

it('keeps a released stroke whose completion is still queued when the grid closes', () => {
  vi.useFakeTimers();
  render(<Probe />, { wrapper: Wrapper });
  const from = new Date('2026-12-03T09:00:00Z');
  const to = new Date('2026-12-03T10:00:00Z');

  act(() => context.edit({ mode: 'add', date: from }));
  act(() => context.edit({ mode: 'add', date: to }));
  act(() => context.endEditing());
  act(() => context.cancelEditing());
  act(() => vi.advanceTimersByTime(500));

  expect(context.selectedTimeBlocks.data.length).toBeGreaterThan(0);
  expect(context.editing.enabled).toBe(false);
});
