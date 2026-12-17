// @vitest-environment jsdom
import type { MeetRoomView } from '@tuturuuu/realtime/meet';
import { act, cleanup, render } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import {
  hostLaunchSummons,
  type LiveActivitiesView,
} from '../lib/live-activities-state';
import { usePromptedStage } from './use-prompted-stage';
import { useStageLayout } from './use-stage-layout';

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.sessionStorage.clear();
});

const room = (features: string[]): LiveActivitiesView => ({
  settingsFeatures: features,
  roomActivities: { live: [], grant: {} },
  selfUserId: 'host',
  role: 'host',
  participants: {},
  settings: {},
});

type Opener = (id: string) => void;

function hostOpens(view: LiveActivitiesView, ids: string[]) {
  const summon = vi.fn<(view: MeetRoomView) => void>();
  let open: Opener = () => {};
  function Harness() {
    const stage = useStageLayout({
      accountId: 'host',
      meetingId: 'm1',
      isAvailable: () => true,
      tier: 'phone',
    });
    const prompted = usePromptedStage({
      stage,
      accountId: 'host',
      meetingId: 'm1',
      canBroadcast: true,
      summonsOnLaunch: (activityId) => hostLaunchSummons(view, activityId),
    });
    prompted.bindSummon((target) => summon(target));
    open = (id) => prompted.prompt.requestOpen(id, { label: id });
    return <NextIntlClientProvider locale="en" messages={messages} />;
  }
  render(<Harness />);
  for (const id of ids) act(() => open(id));
  return summon;
}

describe("a host's open and the room Summon", () => {
  it('invites instead of moving people where the room runs live activities', () => {
    const summon = hostOpens(room(['liveActivities']), [
      'tool:live-qa',
      'document',
      'board',
    ]);
    expect(summon).not.toHaveBeenCalled();
  });

  it('keeps the Summon in rooms without live activities', () => {
    const summon = hostOpens(room([]), ['tool:live-qa']);
    expect(summon).toHaveBeenCalledWith({
      surface: 'tool',
      toolId: 'live-qa',
    });
  });

  it.each([
    [['liveActivities'], 'tool:polls', false],
    [['liveActivities'], 'programming', false],
    [['liveActivities'], 'breakouts', true],
    [[], 'tool:polls', true],
  ])('hostLaunchSummons(%j, %s) is %s', (features, id, expected) => {
    expect(hostLaunchSummons(room(features), id)).toBe(expected);
  });
});
