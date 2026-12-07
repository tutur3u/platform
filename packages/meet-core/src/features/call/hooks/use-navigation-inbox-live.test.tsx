// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { toast } from '@tuturuuu/ui/sonner';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import { LIVE_CLOSE_RETURN_MS } from './live-activity-inbox';
import { useNavigationInbox } from './use-navigation-inbox';

vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: Object.assign(vi.fn(), { dismiss: vi.fn(), error: vi.fn() }),
}));

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.mocked(toast).mockReset();
  vi.mocked(toast.dismiss).mockReset();
});

const HOST = '00000000-0000-4000-8000-000000000001';
const SELF = '00000000-0000-4000-8000-000000000002';
const polls = { surface: 'tool', toolId: 'polls' } as const;
const events = [
  {
    id: 'close-1',
    mode: 'activity.close',
    from: HOST,
    view: polls,
    forced: true,
  },
] as const;

function mount(liveIds: string[]) {
  const closeActivity = vi.fn();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <NextIntlClientProvider locale="en" messages={messages}>
      {children}
    </NextIntlClientProvider>
  );
  const view = renderHook(
    ({ ids }: { ids: string[] }) =>
      useNavigationInbox({
        events: [...events],
        selfUserId: SELF,
        followingRef: { current: null },
        autoFollow: true,
        presenters: new Map(),
        onPresenters: () => {},
        canOpen: () => true,
        go: () => undefined,
        startFollowing: () => {},
        endFollowing: () => {},
        closeActivity,
        nameOf: () => 'Hana',
        label: () => 'Polls',
        liveActivities: { enabled: true, liveIds: ids },
      }),
    { wrapper, initialProps: { ids: liveIds } }
  );
  return { view, closeActivity };
}

it('returns people to the call when the closed activity stays closed', () => {
  const { closeActivity } = mount([]);
  act(() => vi.advanceTimersByTime(LIVE_CLOSE_RETURN_MS));
  expect(closeActivity).toHaveBeenCalledWith(polls);
});

it('keeps people in an activity that goes live again within the countdown', () => {
  const { view, closeActivity } = mount([]);
  act(() => vi.advanceTimersByTime(3000));
  view.rerender({ ids: ['tool:polls'] });
  expect(toast.dismiss).toHaveBeenCalledWith('meet-live-close:tool:polls');
  act(() => vi.advanceTimersByTime(LIVE_CLOSE_RETURN_MS));
  expect(closeActivity).not.toHaveBeenCalled();
});

it('still closes when an unrelated activity starts', () => {
  const { view, closeActivity } = mount([]);
  view.rerender({ ids: ['tool:quiz'] });
  act(() => vi.advanceTimersByTime(LIVE_CLOSE_RETURN_MS));
  expect(closeActivity).toHaveBeenCalledWith(polls);
});
