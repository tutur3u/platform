import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement, ReactNode } from 'react';
import { beforeEach, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  section: vi.fn(() => null),
  ended: vi.fn(() => null),
  projects: vi.fn(() => null),
  record: vi.fn(() => null),
  rename: vi.fn(() => null),
}));
vi.mock('@tuturuuu/meet-core/features/meeting-record/meeting-projects', () => ({
  MeetingProjects: mocks.projects,
}));
vi.mock(
  '@tuturuuu/meet-core/features/meeting-record/meeting-record-section',
  () => ({ MeetingRecordSection: mocks.record })
);
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));
vi.mock('next/link', () => ({ default: () => null }));
vi.mock('@tuturuuu/ui/button', () => ({ Button: () => null }));
vi.mock('@tuturuuu/ui/card', () => ({
  Card: () => null,
  CardContent: () => null,
  CardDescription: () => null,
  CardHeader: () => null,
  CardTitle: () => null,
}));
vi.mock('@/constants/common', () => ({
  CALENDAR_URL: 'https://calendar.example.test',
}));
vi.mock('@/features/call/components/call-ended', () => ({
  CallEnded: mocks.ended,
}));
vi.mock('@/features/call/components/meeting-local-time', () => ({
  MeetingLocalTime: () => null,
}));
vi.mock('@/features/meeting-ai/meeting-ai-overview', () => {
  throw new Error('the runtime meeting view must not load the old overview');
});
vi.mock('@/features/meeting-notes/meeting-notes-section', () => ({
  MeetingNotesSection: mocks.section,
}));
vi.mock('../app/[locale]/[wsId]/meetings/[meetingId]/meeting-actions', () => ({
  MeetingActions: () => null,
}));
vi.mock(
  '../app/[locale]/[wsId]/meetings/[meetingId]/meeting-detail-rename-button',
  () => ({ MeetingDetailRenameButton: mocks.rename })
);
vi.mock(
  '../app/[locale]/[wsId]/meetings/[meetingId]/recording-sessions-overview',
  () => ({ RecordingSessionsOverview: () => null })
);
vi.mock('./meeting-duration-view', () => ({ MeetingDurationInfo: () => null }));

vi.mock('@/features/meeting-ai/use-meeting-ai', () => ({
  useMeetingAi: () => ({
    data: {
      configured: true,
      canManage: false,
      chunks: [],
      sessions: [
        {
          id: 'session',
          notes_status: 'completed',
          notes: {
            incomplete: true,
            summary: 'Saved summary',
            decisions: [],
            actionItems: [],
            openQuestions: [],
          },
        },
      ],
    },
    isLoading: false,
    error: null,
  }),
}));
vi.mock('@/features/meeting-ai/meeting-followups', () => ({
  MeetingFollowups: () => null,
}));
vi.mock('@/features/meeting-ai/notes-sharing-control', () => ({
  NotesSharingControl: () => null,
}));
vi.mock('@/features/meeting-notes/manual-meeting-task', () => ({
  ManualMeetingTask: () => null,
}));

import { MeetSettingsButton } from '@tuturuuu/meet-core/features/meet-settings/settings-button';
import { MeetingView } from './meeting-view';

function findByType(node: ReactNode, type: unknown): ReactElement[] {
  if (Array.isArray(node)) return node.flatMap((n) => findByType(n, type));
  if (!node || typeof node !== 'object' || !('props' in node)) return [];
  const element = node as ReactElement<{ children?: ReactNode }>;
  return [
    ...(element.type === type ? [element] : []),
    ...findByType(element.props.children, type),
  ];
}

const meetingId = '10000000-0000-4000-8000-000000000001';
function model(detail: Record<string, unknown>) {
  return {
    kind: 'meeting',
    workspace: {
      user: { id: 'viewer-id' },
      workspaceSlug: 'personal',
      wsId: 'canonical-workspace',
    },
    detail: {
      meeting: {
        id: meetingId,
        name: null,
        time: '2026-10-05T10:00:00Z',
        created_at: '2026-10-05T09:00:00Z',
        creator: { display_name: 'Host' },
      },
      isHost: false,
      ...detail,
    },
  } as unknown as Parameters<typeof MeetingView>[0]['model'];
}
const sectionProps = (policy: unknown) => ({
  accountId: 'viewer-id',
  wsId: 'canonical-workspace',
  meetingId,
  title: 'untitled_meeting',
  isHost: false,
  policy,
});

beforeEach(() => vi.clearAllMocks());

test('active meetings render the shared notes and transcript section', () => {
  const policy = {
    ended: false,
    canReadNotes: true,
    settings: { shareNotes: true },
  };
  const view = MeetingView({
    model: model({
      kind: 'active',
      policy,
      calendarEvent: null,
      durationSeconds: 3600,
    }),
  });
  const [section] = findByType(view, mocks.section);
  expect(section?.props).toEqual(sectionProps(policy));
});

test('ended meetings open the notes and transcript tabs inside the ended screen', () => {
  const policy = { ended: true, canReadNotes: true, settings: {} };
  const view = MeetingView({ model: model({ kind: 'ended', policy }) });
  expect(view.type).toBe(mocks.ended);
  expect(view.props).toHaveProperty('startedAt');
  expect(view.props.notes.type).toBe(mocks.section);
  expect(view.props.notes.props).toEqual({
    ...sectionProps(policy),
    sharingControl: false,
  });
});

test('ended meetings keep notes closed for viewers the policy denies', () => {
  const policy = { ended: true, canReadNotes: false };
  const view = MeetingView({ model: model({ kind: 'ended', policy }) });
  expect(view.props.canReadNotes).toBe(false);
});

test.each(['active', 'ended'] as const)(
  'the %s detail exposes rename only when the loader allows it',
  (kind) => {
    const detail = {
      kind,
      policy: { ended: kind === 'ended', canReadNotes: false },
      calendarEvent: null,
      durationSeconds: 0,
    };
    const rename = (canRename: boolean) => {
      const view = MeetingView({ model: model({ ...detail, canRename }) });
      return findByType(
        kind === 'ended' ? view.props.renameAction : view,
        mocks.rename
      );
    };
    expect(rename(false)).toEqual([]);
    expect(rename(true)[0]?.props).toMatchObject({
      accountId: 'viewer-id',
      meetingId,
      wsId: 'canonical-workspace',
    });
  }
);

const recordProps = {
  wsId: 'canonical-workspace',
  meetingId,
  workspaceSlug: 'personal',
};

test('active meetings show their Projects and the meeting record', () => {
  const view = MeetingView({
    model: model({
      kind: 'active',
      policy: { ended: false, canReadNotes: false },
      calendarEvent: null,
      durationSeconds: 0,
    }),
  });
  const [projects] = findByType(view, mocks.projects);
  expect(projects?.props).toEqual({ wsId: 'canonical-workspace', meetingId });
  const [record] = findByType(view, mocks.record);
  expect(record?.props).toEqual(recordProps);
});

test('ended meetings keep the meeting record and Projects for review', () => {
  const policy = { ended: true, canReadNotes: false };
  const view = MeetingView({ model: model({ kind: 'ended', policy }) });
  expect(view.props.record.type).toBe(mocks.record);
  expect(view.props.record.props).toEqual({
    ...recordProps,
    withProjects: true,
  });
});

test('renders the shared calm coverage notice on the ended route', async () => {
  const policy = { ended: true, canReadNotes: true };
  const view = MeetingView({ model: model({ kind: 'ended', policy }) });
  const props = view.props.notes.props;
  const { MeetingNotesSection } = await vi.importActual<
    typeof import('@/features/meeting-notes/meeting-notes-section')
  >('@/features/meeting-notes/meeting-notes-section');
  const html = renderToStaticMarkup(
    createElement(
      MeetingNotesSection,
      props as Parameters<typeof MeetingNotesSection>[0]
    )
  );
  expect(html).toContain('role="note"');
  expect(html).toContain('partial_notice_body');
  expect(html).not.toContain('role="alert"');
});

test('ended meetings pass the detail model workspace and recording access', () => {
  const policy = { ended: true, canReadNotes: false };
  for (const access of [false, true]) {
    const view = MeetingView({
      model: model({
        kind: 'ended',
        policy,
        canReadWorkspace: access,
        canReadRecordings: access,
      }),
    });
    expect(view.props.canReadWorkspace).toBe(access);
    expect(view.props.canReadRecordings).toBe(access);
    // A workspace GUEST gets neither New meeting nor the workspace list.
    expect(view.props.canStartMeeting).toBe(access);
    expect(view.props.backHref).toBe(access ? '/personal/meetings' : '/');
  }
});

test.each([true, false])(
  'a meeting’s details open its settings for everyone (host: %s)',
  (isHost) => {
    const view = MeetingView({
      model: model({
        kind: 'active',
        isHost,
        policy: { ended: false, canReadNotes: false },
        calendarEvent: null,
        durationSeconds: 0,
      }),
    });
    expect(findByType(view, MeetSettingsButton)).toHaveLength(1);
  }
);
