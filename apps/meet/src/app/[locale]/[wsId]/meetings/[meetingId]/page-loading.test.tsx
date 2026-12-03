import { beforeEach, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  context: vi.fn(),
  member: vi.fn(),
  meeting: vi.fn(),
  permissions: vi.fn(),
  policy: vi.fn(),
  calendar: vi.fn(),
  eq: vi.fn(),
  section: vi.fn(() => null),
  ended: vi.fn(() => null),
  rename: vi.fn(() => null),
}));
vi.mock('../../workspace-context', () => ({
  getMeetWorkspaceContext: mocks.context,
  getMeetWorkspaceMemberAccess: mocks.member,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: async () => {
    const query = { select: () => query, eq: mocks.eq, single: mocks.meeting };
    mocks.eq.mockReturnValue(query);
    return { from: () => query };
  },
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.permissions,
}));
vi.mock('@/features/meeting-ai/server/room-access', () => ({
  readMeetingRoomPolicy: mocks.policy,
}));
vi.mock('./meeting-calendar-event', () => ({
  loadMeetingCalendarEvent: mocks.calendar,
}));
vi.mock('@/constants/common', () => ({
  CALENDAR_URL: 'https://calendar.example.test',
}));
vi.mock('@tuturuuu/meet-core/features/meeting-record/meeting-projects', () => ({
  MeetingProjects: () => null,
}));
vi.mock(
  '@tuturuuu/meet-core/features/meeting-record/meeting-record-section',
  () => ({ MeetingRecordSection: () => null })
);
vi.mock('next/server', () => ({ connection: async () => {} }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('not_found');
  },
}));
vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => key,
}));
vi.mock('next/link', () => ({ default: () => null }));
vi.mock('@tuturuuu/icons', () => ({
  ArrowLeft: () => null,
  Calendar: () => null,
  Clock: () => null,
  ExternalLink: () => null,
  Users: () => null,
  Video: () => null,
}));
vi.mock('@tuturuuu/ui/button', () => ({ Button: () => null }));
vi.mock('@tuturuuu/ui/card', () => ({
  Card: () => null,
  CardContent: () => null,
  CardDescription: () => null,
  CardHeader: () => null,
  CardTitle: () => null,
}));
vi.mock('@/features/call/components/call-ended', () => ({
  CallEnded: mocks.ended,
}));
vi.mock('@/features/call/components/meeting-duration-info', () => ({
  MeetingDurationInfo: () => null,
}));
vi.mock('@/features/call/components/meeting-local-time', () => ({
  MeetingLocalTime: () => null,
}));
vi.mock('@/features/call/components/meeting-public-settings', () => ({
  MeetingPublicSettings: () => null,
}));
vi.mock('@/features/meeting-notes/meeting-notes-section', () => ({
  MeetingNotesSection: mocks.section,
}));
vi.mock('./meeting-actions', () => ({ MeetingActions: () => null }));
vi.mock('./meeting-detail-rename', () => ({
  MeetingDetailRename: mocks.rename,
}));
vi.mock('./recording-sessions-overview', () => ({
  RecordingSessionsOverview: () => null,
}));

import type { ReactElement, ReactNode } from 'react';
import MeetingDetailPage from './page';

function findByType(node: ReactNode, type: unknown): ReactElement[] {
  if (Array.isArray(node)) return node.flatMap((n) => findByType(n, type));
  if (!node || typeof node !== 'object' || !('props' in node)) return [];
  const element = node as ReactElement<{ children?: ReactNode }>;
  return [
    ...(element.type === type ? [element] : []),
    ...findByType(element.props.children, type),
  ];
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
const actor = { id: 'actor-id' };
const permission = { withoutPermission: () => false };
const active = { ended: false, canReadNotes: true };
const props = {
  params: Promise.resolve({
    wsId: 'personal',
    meetingId: '10000000-0000-4000-8000-000000000001',
  }),
};
async function reachPolicy() {
  await vi.waitFor(() => expect(mocks.policy).toHaveBeenCalledTimes(1));
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.context.mockResolvedValue({
    user: actor,
    wsId: 'canonical-workspace',
    workspaceSlug: 'personal',
  });
  mocks.meeting.mockResolvedValue({
    data: {
      id: '10000000-0000-4000-8000-000000000001',
      creator_id: actor.id,
      name: 'Meeting',
      creator: { display_name: 'Host' },
      time: '2026-10-05T10:00:00Z',
      created_at: '2026-10-05T09:00:00Z',
    },
    error: null,
  });
  mocks.permissions.mockResolvedValue(permission);
  mocks.policy.mockResolvedValue(active);
  mocks.calendar.mockResolvedValue(null);
  mocks.member.mockResolvedValue(true);
});

test('starts scoped permissions while room policy is pending, without reading Calendar', async () => {
  const policy = deferred<typeof active>();
  mocks.policy.mockReturnValue(policy.promise);
  const loading = MeetingDetailPage(props);
  await reachPolicy();
  expect(mocks.permissions).toHaveBeenCalledWith({
    user: actor,
    wsId: 'canonical-workspace',
  });
  expect(mocks.eq).toHaveBeenCalledWith(
    'id',
    '10000000-0000-4000-8000-000000000001'
  );
  expect(mocks.eq).toHaveBeenCalledWith('ws_id', 'canonical-workspace');
  expect(mocks.policy).toHaveBeenCalledWith({
    meetingId: '10000000-0000-4000-8000-000000000001',
    wsId: 'canonical-workspace',
    userId: actor.id,
    isHost: true,
  });
  expect(mocks.calendar).not.toHaveBeenCalled();
  policy.resolve(active);
  await loading;
  expect(mocks.calendar).toHaveBeenCalledWith(
    expect.objectContaining({
      permissions: permission,
      wsId: 'canonical-workspace',
      meetingId: '10000000-0000-4000-8000-000000000001',
    })
  );
});

test('active rooms wait for permission completion before Calendar access', async () => {
  const permissions = deferred<typeof permission>();
  mocks.permissions.mockReturnValue(permissions.promise);
  const loading = MeetingDetailPage(props);
  await reachPolicy();
  expect(mocks.calendar).not.toHaveBeenCalled();
  permissions.resolve(permission);
  await loading;
  expect(mocks.calendar).toHaveBeenCalledTimes(1);
});

test('ended rooms return without waiting for a pending permission read', async () => {
  mocks.permissions.mockReturnValue(new Promise(() => {}));
  mocks.policy.mockResolvedValue({ ended: true, canReadNotes: false });
  const result = await MeetingDetailPage(props);
  expect(result.props).toEqual(
    expect.objectContaining({
      meetingId: '10000000-0000-4000-8000-000000000001',
      wsId: 'canonical-workspace',
      accountId: actor.id,
    })
  );
  expect(mocks.calendar).not.toHaveBeenCalled();
});

test('ended rooms ignore a rejected permission lookup as before', async () => {
  mocks.permissions.mockRejectedValue(new Error('permission_failed'));
  mocks.policy.mockResolvedValue({ ended: true, canReadNotes: false });
  await expect(MeetingDetailPage(props)).resolves.toBeDefined();
  expect(mocks.calendar).not.toHaveBeenCalled();
});

test('room-policy failure retains precedence over a concurrent permission failure', async () => {
  const policy = deferred<typeof active>();
  mocks.policy.mockReturnValue(policy.promise);
  mocks.permissions.mockRejectedValue(new Error('permission_failed'));
  const loading = MeetingDetailPage(props);
  const rejected = expect(loading).rejects.toThrow('policy_failed');
  await reachPolicy();
  policy.reject(new Error('policy_failed'));
  await rejected;
  expect(mocks.calendar).not.toHaveBeenCalled();
});

test('active rooms propagate permission failures before Calendar reads', async () => {
  mocks.permissions.mockRejectedValue(new Error('permission_failed'));
  await expect(MeetingDetailPage(props)).rejects.toThrow('permission_failed');
  expect(mocks.calendar).not.toHaveBeenCalled();
});

test('workspace denial prevents policy, permission, and meeting reads', async () => {
  mocks.context.mockRejectedValue(new Error('workspace_denied'));
  await expect(MeetingDetailPage(props)).rejects.toThrow('workspace_denied');
  expect(mocks.meeting).not.toHaveBeenCalled();
  expect(mocks.policy).not.toHaveBeenCalled();
  expect(mocks.permissions).not.toHaveBeenCalled();
});

test.each([
  { data: null, error: null },
  { data: null, error: new Error('query_failed') },
])(
  'missing or failed scoped meetings prevent independent reads',
  async (response) => {
    mocks.meeting.mockResolvedValue(response);
    await expect(MeetingDetailPage(props)).rejects.toThrow('not_found');
    expect(mocks.policy).not.toHaveBeenCalled();
    expect(mocks.permissions).not.toHaveBeenCalled();
  }
);

test('active rooms hand the room policy to the shared notes section', async () => {
  const policy = {
    ended: false,
    canReadNotes: false,
    settings: { shareNotes: false },
  };
  mocks.policy.mockResolvedValue(policy);
  const result = await MeetingDetailPage(props);
  const [section] = findByType(result, mocks.section);
  expect(section?.props).toEqual({
    accountId: 'actor-id',
    wsId: 'canonical-workspace',
    meetingId: '10000000-0000-4000-8000-000000000001',
    title: 'Meeting',
    isHost: true,
    policy,
  });
  expect(findByType(result, mocks.rename)[0]?.props).toEqual({
    accountId: actor.id,
    meetingId: '10000000-0000-4000-8000-000000000001',
    name: 'Meeting',
    wsId: 'canonical-workspace',
  });
});

test('ended rooms hand the notes reader and start time to the recap', async () => {
  const policy = {
    ended: true,
    canReadNotes: true,
    settings: { shareNotesAfterMeeting: true },
  };
  mocks.policy.mockResolvedValue(policy);
  const result = await MeetingDetailPage(props);
  expect(result.type).toBe(mocks.ended);
  expect(result.props).toHaveProperty('startedAt');
  expect(findByType(result.props.renameAction, mocks.rename)[0]).toBeDefined();
  expect(result.props.notes.type).toBe(mocks.section);
  expect(result.props.notes.props).toEqual({
    accountId: 'actor-id',
    wsId: 'canonical-workspace',
    meetingId: '10000000-0000-4000-8000-000000000001',
    title: 'Meeting',
    isHost: true,
    policy,
    sharingControl: false,
  });
});

test('ended rooms keep notes closed for viewers the policy denies', async () => {
  mocks.policy.mockResolvedValue({ ended: true, canReadNotes: false });
  const result = await MeetingDetailPage(props);
  expect(result.props.canReadNotes).toBe(false);
});

test('a workspace GUEST gets no workspace links on the ended recap', async () => {
  mocks.member.mockResolvedValue(false);
  mocks.policy.mockResolvedValue({
    ended: true,
    canReadNotes: false,
    canReadRecordings: false,
    memberCanReadRecordings: true,
  });
  const result = await MeetingDetailPage(props);
  expect(mocks.member).toHaveBeenCalledWith('canonical-workspace', actor.id);
  expect(result.props).toEqual(
    expect.objectContaining({
      canReadWorkspace: false,
      canReadRecordings: false,
      canStartMeeting: false,
      backHref: '/',
    })
  );
});

test('a member the room removed reads no recordings by membership', async () => {
  mocks.policy.mockResolvedValue({
    ended: true,
    canReadNotes: false,
    canReadRecordings: false,
    memberCanReadRecordings: false,
  });
  const result = await MeetingDetailPage(props);
  expect(result.props).toEqual(
    expect.objectContaining({
      canReadWorkspace: true,
      canReadRecordings: false,
      canStartMeeting: true,
      backHref: '/personal/meetings',
    })
  );
});

test('a workspace MEMBER reads shared recordings while notes stay private', async () => {
  mocks.policy.mockResolvedValue({
    ended: true,
    canReadNotes: false,
    canReadRecordings: false,
    memberCanReadRecordings: true,
  });
  const result = await MeetingDetailPage(props);
  expect(result.props).toEqual(
    expect.objectContaining({
      canReadNotes: false,
      canReadWorkspace: true,
      canReadRecordings: true,
    })
  );
});
