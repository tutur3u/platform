// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { LiveActivityActions } from '../lib/live-activity-actions';
import {
  syncLiveActivities,
  useLiveActivities,
  useLiveActivitiesBridge,
} from './use-live-activities';

const actions: LiveActivityActions = {
  startLiveActivity: vi.fn(() => Promise.resolve()),
  closeLiveActivity: vi.fn(() => Promise.resolve()),
  inviteLiveActivity: vi.fn(() => Promise.resolve()),
  setActivityStartGrant: vi.fn(() => Promise.resolve()),
};
const state = (
  live: { id: string; startedBy: string; startedAt: number }[]
) => ({
  admission: 'admitted',
  ended: false,
  settingsFeatures: ['liveActivities'],
  roomActivities: { live, grant: {} },
  selfUserId: 'u1',
  participants: {},
  settings: {},
});

afterEach(() => {
  act(() => syncLiveActivities(null));
  cleanup();
});

function mountBridge(initial: ReturnType<typeof state>) {
  const seen: (number | null)[] = [];
  const reader = renderHook(() => {
    const live = useLiveActivities();
    seen.push(live ? live.live.length : null);
    return live;
  });
  const bridge = renderHook(
    (props) => useLiveActivitiesBridge(actions, props),
    {
      initialProps: initial,
    }
  );
  return { seen, reader, bridge };
}

it('replaces the snapshot in place while the room updates', () => {
  const { seen, bridge } = mountBridge(state([]));
  seen.length = 0;
  bridge.rerender(state([{ id: 'tool:polls', startedBy: 'u1', startedAt: 1 }]));
  bridge.rerender(state([]));
  expect(seen).not.toContain(null);
  expect(seen).toEqual([1, 0]);
});

it('clears the store when live activities turn off or the call unmounts', () => {
  const { reader, bridge } = mountBridge(state([]));
  expect(reader.result.current).not.toBeNull();
  bridge.rerender({ ...state([]), ended: true });
  expect(reader.result.current).toBeNull();
  bridge.rerender(state([]));
  expect(reader.result.current).not.toBeNull();
  bridge.unmount();
  expect(reader.result.current).toBeNull();
});
