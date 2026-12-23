// @vitest-environment jsdom
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from '@tanstack/react-query';
import { act, cleanup, render } from '@testing-library/react';
import type { Timeblock } from '@tuturuuu/types/primitives/Timeblock';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  TimeBlockingProvider,
  useTimeBlocking,
} from './time-blocking-provider';

type Payload = { timeblocks: Timeblock[] };

const mocks = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}));
vi.mock('@tuturuuu/internal-api', () => ({
  getMeetPlanSnapshot: vi.fn(),
  replaceMeetAvailability: mocks.replace,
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

/** Feeds the provider from the query cache, as the plan page does. */
function LivePlan() {
  const { data } = useQuery({
    queryKey: ['meet-plan', 'plan'],
    queryFn: async () => ({ plan, timeblocks: [] as Timeblock[] }),
    enabled: false,
    initialData: { plan, timeblocks: [] as Timeblock[] },
  });
  return (
    <TimeBlockingProvider
      platformUser={user as never}
      plan={plan as never}
      users={[user as never]}
      timeblocks={data.timeblocks}
    >
      <Probe />
    </TimeBlockingProvider>
  );
}

const answer = (ms: number) => (_planId: string, payload: Payload) =>
  new Promise((done) => {
    setTimeout(
      () =>
        done({
          plan,
          timeblocks: payload.timeblocks.map((timeblock) => ({
            ...timeblock,
            is_guest: false,
            user_id: user.id,
          })),
        }),
      ms
    );
  });
const refuse = (ms: number) => () =>
  new Promise((_done, fail) => {
    setTimeout(() => fail(new Error('offline')), ms);
  });

/** Moves time in small steps, so that React renders between timers. */
async function wait(ms: number) {
  for (let passed = 0; passed < ms; passed += 50) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
  }
}

async function paint(from: string, to: string) {
  const at = (time: string) => new Date(`2026-12-03T${time}:00`);
  act(() => context.edit({ mode: 'add', date: at(from) }));
  act(() => context.edit({ mode: 'add', date: at(to) }));
  act(() => context.endEditing());
  await wait(100);
}

const sentBlocks = (call: number) =>
  (mocks.replace.mock.calls[call]?.[1] as Payload | undefined)?.timeblocks
    .length;

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  mocks.replace.mockReset();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <LivePlan />
    </QueryClientProvider>
  );
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('sends one save for one change while the server takes two seconds', async () => {
  mocks.replace.mockImplementation(answer(2000));
  await paint('09:00', '10:00');
  await wait(1000);
  expect(context.isSaving).toBe(true);

  await wait(5000);
  expect(mocks.replace).toHaveBeenCalledTimes(1);
  expect(context.isSaving).toBe(false);
  expect(context.isDirty).toBe(false);
  expect(context.saveFailed).toBe(false);
  expect(context.selectedTimeBlocks.data).toHaveLength(1);
});

it('stops after a failed save and keeps the painted times', async () => {
  mocks.replace.mockImplementation(refuse(100));
  await paint('09:00', '10:00');
  await wait(5000);

  expect(mocks.replace).toHaveBeenCalledTimes(1);
  expect(context.saveFailed).toBe(true);
  expect(context.isDirty).toBe(true);
  expect(context.isSaving).toBe(false);
  expect(context.selectedTimeBlocks.data).toHaveLength(1);
});

it('saves again after a failure when the person paints', async () => {
  mocks.replace.mockImplementationOnce(refuse(100));
  mocks.replace.mockImplementation(answer(100));
  await paint('09:00', '10:00');
  await wait(1000);
  expect(context.saveFailed).toBe(true);

  await paint('13:00', '14:00');
  expect(context.saveFailed).toBe(false);
  await wait(3000);
  expect(mocks.replace).toHaveBeenCalledTimes(2);
  expect(sentBlocks(1)).toBe(2);
  expect(context.isDirty).toBe(false);
});

it('saves again after a failure when the person presses Save', async () => {
  mocks.replace.mockImplementationOnce(refuse(100));
  mocks.replace.mockImplementation(answer(100));
  await paint('09:00', '10:00');
  await wait(1000);
  expect(context.saveFailed).toBe(true);

  act(() => {
    context.handleSave();
  });
  await wait(3000);
  expect(mocks.replace).toHaveBeenCalledTimes(2);
  expect(context.saveFailed).toBe(false);
  expect(context.isDirty).toBe(false);
});

it('keeps times painted during a save and saves them next', async () => {
  mocks.replace.mockImplementation(answer(2000));
  await paint('09:00', '10:00');
  await wait(1000);
  await paint('13:00', '14:00');
  expect(mocks.replace).toHaveBeenCalledTimes(1);

  await wait(1400);
  expect(context.selectedTimeBlocks.data).toHaveLength(2);
  expect(context.isDirty).toBe(true);

  await wait(5000);
  expect(mocks.replace).toHaveBeenCalledTimes(2);
  expect([sentBlocks(0), sentBlocks(1)]).toEqual([1, 2]);
  expect(context.selectedTimeBlocks.data).toHaveLength(2);
  expect(context.isDirty).toBe(false);
});

it('saves times painted during a save that then fails', async () => {
  mocks.replace.mockImplementationOnce(refuse(2000));
  mocks.replace.mockImplementation(answer(100));
  await paint('09:00', '10:00');
  await wait(1000);
  await paint('13:00', '14:00');
  await wait(5000);

  expect(mocks.replace).toHaveBeenCalledTimes(2);
  expect(sentBlocks(1)).toBe(2);
  expect(context.saveFailed).toBe(false);
  expect(context.isDirty).toBe(false);
});

it('still shows a failure after a change was undone during the save', async () => {
  mocks.replace.mockImplementation(refuse(2000));
  await paint('09:00', '10:00');
  await wait(1000);
  await paint('13:00', '14:00');
  act(() => context.undo());
  await wait(5000);

  expect(mocks.replace).toHaveBeenCalledTimes(1);
  expect(context.selectedTimeBlocks.data).toHaveLength(1);
  expect(context.saveFailed).toBe(true);
  expect(context.isDirty).toBe(true);
});
