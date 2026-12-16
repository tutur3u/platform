import { MEET_WORKSPACE_ROOM_DEFAULT_KEYS } from '@tuturuuu/realtime/meet/room-defaults-schema';
import { describe, expect, it } from 'vitest';
import { pageSettings } from './page-settings';
import { SCOPED_PAGES } from './pages';
import {
  type LiveSettingAccess,
  liveSettingReason,
  type MeetSettingKey,
  routeSettingReason,
  sharedReason,
  workspaceSettingReason,
} from './setting-access';

const everySetting = [
  ...new Set(SCOPED_PAGES.flatMap((page) => pageSettings(page, 'workspace'))),
];
const live = (over: Partial<LiveSettingAccess> = {}): LiveSettingAccess => ({
  host: false,
  cohost: false,
  managesParticipants: false,
  outside: false,
  maximum: 50,
  viewersAvailable: true,
  eventHost: true,
  ...over,
});
const changeable = (reason: (key: MeetSettingKey) => string | null) =>
  everySetting.filter((key) => reason(key) === null).sort();
const without = (...keys: MeetSettingKey[]) =>
  everySetting
    .filter((key) => !keys.includes(key) && key !== 'roomMiraEnabled')
    .sort();

describe('in the call', () => {
  it('lets the host change everything the plan includes', () => {
    const host = live({ host: true, managesParticipants: true });
    expect(changeable((key) => liveSettingReason(key, host))).toEqual(
      without()
    );
    const basic = { ...host, maximum: undefined, viewersAvailable: false };
    for (const key of [
      'maxParticipants',
      'admissionClosed',
      'viewersByDefault',
    ] as const)
      expect(liveSettingReason(key, basic)).toBe('plan');
  });

  it('offers event mode to staff hosts only', () => {
    expect(liveSettingReason('eventMode', live({ host: true }))).toBeNull();
    for (const other of [
      live({ host: true, eventHost: false }),
      live({ cohost: true }),
    ])
      expect(liveSettingReason('eventMode', other)).not.toBeNull();
  });

  it('lets a co-host change everything but notes and event mode', () => {
    const cohost = live({ cohost: true, managesParticipants: true });
    expect(changeable((key) => liveSettingReason(key, cohost))).toEqual(
      without('shareNotes', 'shareNotesAfterMeeting', 'eventMode')
    );
    expect(liveSettingReason('shareNotes', cohost)).toBe('host');
  });

  it('keeps a co-host from another workspace away from shared data', () => {
    const outside = live({
      cohost: true,
      managesParticipants: true,
      outside: true,
    });
    for (const key of [
      'shareRecordings',
      'allowParticipantRecording',
      'publicLinkPreview',
      'allowAnonymousGuests',
      'saveChat',
    ] as const)
      expect(liveSettingReason(key, outside)).toBe('host');
    expect(liveSettingReason('micsLocked', outside)).toBeNull();
  });

  it('gives a participant manager only the media locks and the join QR', () => {
    const manager = live({ managesParticipants: true });
    expect(changeable((key) => liveSettingReason(key, manager))).toEqual(
      [
        'micsLocked',
        'camerasLocked',
        'screensLocked',
        'joinQrHidden',
        'joinQrAutoHide',
        'joinQrPinned',
        'joinQrPlacement',
      ].sort()
    );
  });

  it('gives participants and guests nothing', () => {
    expect(changeable((key) => liveSettingReason(key, live()))).toEqual([]);
  });
});

describe('through the settings route', () => {
  const limits = { maxParticipants: 50, viewersByDefault: true };
  it('is the host only', () => {
    expect(
      changeable((key) => routeSettingReason(key, { host: false, limits }))
    ).toEqual([]);
    expect(routeSettingReason('saveChat', { host: false })).toBe('host');
  });
  it('leaves actions that need the live room to the call', () => {
    expect(
      changeable((key) => routeSettingReason(key, { host: true, limits }))
    ).toEqual(without('eventMode', 'clearChat'));
    expect(routeSettingReason('clearChat', { host: true, limits })).toBe(
      'in_meeting'
    );
  });
  it('names the plan when the host does not have a feature', () => {
    const free = { host: true, limits: { viewersByDefault: false } };
    expect(routeSettingReason('viewersByDefault', free)).toBe('plan');
    expect(routeSettingReason('maxParticipants', free)).toBe('plan');
    expect(routeSettingReason('admissionClosed', free)).toBe('plan');
  });
});

describe('for new meetings', () => {
  it('lets a workspace settings manager change exactly the stored defaults', () => {
    expect(
      changeable((key) => workspaceSettingReason(key, { manager: true }))
    ).toEqual([...MEET_WORKSPACE_ROOM_DEFAULT_KEYS, 'roomMiraEnabled'].sort());
  });
  it('tells everyone else who can', () => {
    expect(workspaceSettingReason('saveChat', { manager: false })).toBe(
      'manager'
    );
    expect(workspaceSettingReason('transport', { manager: false })).toBe(
      'in_meeting'
    );
  });
});

it('states a reason once when nothing on the page can change', () => {
  expect(sharedReason(['host', 'host'])).toBe('host');
  expect(sharedReason(['in_meeting', 'manager', 'manager'])).toBe('manager');
  expect(sharedReason(['host', 'plan'])).toBeNull();
  expect(sharedReason(['host', null])).toBeNull();
  expect(sharedReason([])).toBeNull();
});
