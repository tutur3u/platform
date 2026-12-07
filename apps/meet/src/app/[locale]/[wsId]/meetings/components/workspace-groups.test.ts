import { describe, expect, it } from 'vitest';
import type { ScheduledMeeting } from './types';
import {
  groupMeetingsByWorkspace,
  type MeetingWorkspace,
  type WorkspaceMeeting,
} from './workspace-groups';

const workspace = (
  id: string,
  over: Partial<MeetingWorkspace> = {}
): MeetingWorkspace => ({
  avatarUrl: null,
  id,
  name: id,
  personal: false,
  ...over,
});
const entry = (
  id: string,
  owner: MeetingWorkspace,
  time: string | null
): WorkspaceMeeting => ({
  meeting: {
    calendar: null,
    createdAt: '2029-01-01T00:00:00.000Z',
    creatorId: 'actor',
    id,
    name: id,
    time,
    wsId: owner.id,
  } satisfies ScheduledMeeting,
  workspace: owner,
});

const personal = workspace('me', { personal: true });
const acme = workspace('acme');
const beta = workspace('beta');
const ids = (groups: ReturnType<typeof groupMeetingsByWorkspace>) =>
  groups.map((group) => group.workspace.id);

describe('groupMeetingsByWorkspace', () => {
  const upcoming = [
    entry('b1', beta, '2030-01-02T00:00:00.000Z'),
    entry('p1', personal, '2030-03-01T00:00:00.000Z'),
    entry('a1', acme, '2030-01-01T00:00:00.000Z'),
    entry('a2', acme, '2030-02-01T00:00:00.000Z'),
  ];

  it('puts Personal first and orders upcoming workspaces by next start', () => {
    expect(ids(groupMeetingsByWorkspace(upcoming, 'upcoming'))).toEqual([
      'me',
      'acme',
      'beta',
    ]);
  });

  it('orders past workspaces by most recent start', () => {
    const past = [
      entry('a1', acme, '2029-01-01T00:00:00.000Z'),
      entry('b1', beta, '2029-06-01T00:00:00.000Z'),
    ];
    expect(ids(groupMeetingsByWorkspace(past, 'past'))).toEqual([
      'beta',
      'acme',
    ]);
  });

  it('keeps each group in input order and never creates an empty group', () => {
    const groups = groupMeetingsByWorkspace(upcoming, 'upcoming');
    expect(
      groups
        .find((group) => group.workspace.id === 'acme')
        ?.meetings.map((meeting) => meeting.id)
    ).toEqual(['a1', 'a2']);
    expect(groups.every((group) => group.meetings.length > 0)).toBe(true);
    expect(groupMeetingsByWorkspace([], 'upcoming')).toEqual([]);
  });

  it('narrows to one workspace', () => {
    expect(ids(groupMeetingsByWorkspace(upcoming, 'upcoming', 'beta'))).toEqual(
      ['beta']
    );
    expect(groupMeetingsByWorkspace(upcoming, 'upcoming', 'gone')).toEqual([]);
  });

  it('sorts workspaces whose meetings have no start after the rest', () => {
    const entries = [
      entry('x', workspace('undated'), null),
      entry('a1', acme, '2030-01-01T00:00:00.000Z'),
    ];
    expect(ids(groupMeetingsByWorkspace(entries, 'upcoming'))).toEqual([
      'acme',
      'undated',
    ]);
  });
});
