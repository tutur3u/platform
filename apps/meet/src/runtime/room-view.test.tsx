import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement, ReactNode } from 'react';
import { beforeEach, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  section: vi.fn(() => null),
  ended: vi.fn(() => null),
  shell: vi.fn(() => null),
  nameForm: vi.fn(() => null),
}));
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));
vi.mock('@tuturuuu/meet-core/features/call/components/call-ended', () => ({
  CallEnded: mocks.ended,
}));
vi.mock(
  '@tuturuuu/meet-core/features/call/components/device-session-gate',
  () => ({ CallShell: mocks.shell })
);
vi.mock(
  '@tuturuuu/meet-core/features/call/components/participant-name-form',
  () => ({ ParticipantNameForm: mocks.nameForm })
);
vi.mock('@tuturuuu/ui/hooks/use-workspace-visibility', () => ({
  WorkspaceVisibilityProvider: ({ children }: { children: ReactNode }) =>
    children,
}));
vi.mock('@/features/meeting-notes/meeting-notes-section', () => ({
  MeetingNotesSection: mocks.section,
}));
vi.mock('./public-invite-view', () => ({ MeetingPublicInvite: () => null }));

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

import { MeetSettingsProvider } from '@tuturuuu/meet-core/features/meet-settings/open-settings';
import { MeetingAiSettingsAvailability } from '@tuturuuu/meet-core/features/meeting-ai-settings/room-ai-settings';
import { RoomView } from './room-view';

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
function model(
  policy: Record<string, unknown>,
  isHost = false,
  formsEnabled = false,
  classroomToolsEnabled = false
) {
  return {
    kind: 'room',
    formsEnabled,
    classroomToolsEnabled,
    access: {
      meeting: { id: meetingId, name: 'Weekly sync', ws_id: 'ws-1' },
      user: { id: 'viewer-id' },
      isHost,
      canReadWorkspace: true,
      workspaceSlug: 'personal',
    },
    policy,
  } as unknown as Parameters<typeof RoomView>[0]['model'];
}

beforeEach(() => vi.clearAllMocks());

test.each([
  [false, false],
  [true, false],
  [false, true],
  [true, true],
])(
  'passes independent Forms (%s) and classroom (%s) server flags to the live call',
  (formsEnabled, classroomToolsEnabled) => {
    const [shell] = findByType(
      RoomView({
        model: model(
          { ended: false },
          false,
          formsEnabled,
          classroomToolsEnabled
        ),
      }),
      mocks.shell
    );
    expect(shell?.props).toMatchObject({
      formsEnabled,
      classroomToolsEnabled,
      meetingAiSettings: true,
    });
  }
);

test('the in-room ended screen opens the notes and transcript tabs', () => {
  const policy = { ended: true, canReadNotes: true };
  const [ended] = findByType(RoomView({ model: model(policy) }), mocks.ended);
  const props = ended?.props as { notes?: ReactElement };
  expect(props.notes?.type).toBe(mocks.section);
  expect(props.notes?.props).toEqual({
    accountId: 'viewer-id',
    wsId: 'ws-1',
    meetingId,
    title: 'Weekly sync',
    isHost: false,
    policy,
    sharingControl: false,
  });
});

test('the in-room ended screen keeps the reader gate on the policy', () => {
  const policy = { ended: true, canReadNotes: false };
  const [ended] = findByType(RoomView({ model: model(policy) }), mocks.ended);
  expect(ended?.props).toMatchObject({ canReadNotes: false });
});

test('the in-room ended screen opens settings for this meeting', () => {
  const policy = { ended: true, canReadNotes: false };
  const [settings] = findByType(
    RoomView({ model: model(policy, true) }),
    MeetSettingsProvider
  );
  expect(settings?.props).toMatchObject({
    account: { id: 'viewer-id' },
    workspace: { id: 'ws-1', member: true },
    meeting: { id: meetingId, host: true },
  });
});

test('settings on the ended screen offer who pays and the AI models', () => {
  const [available] = findByType(
    RoomView({ model: model({ ended: true }, true) }),
    MeetingAiSettingsAvailability
  );
  expect(available?.props).toMatchObject({ enabled: true });
  expect(findByType(available, mocks.ended)).toHaveLength(1);
});

test.each([true, false])(
  'tells settings whether the meeting is an event room (%s)',
  (eventRoom) => {
    const flag = { isEventRoom: eventRoom };
    const open = { ...model({ ended: false }, true), ...flag };
    const [shell] = findByType(RoomView({ model: open }), mocks.shell);
    expect(shell?.props).toMatchObject({ eventRoom });
    const ended = { ...model({ ended: true }, true), ...flag };
    const [settings] = findByType(
      RoomView({ model: ended }),
      MeetSettingsProvider
    );
    expect(settings?.props).toMatchObject({ meeting: { eventRoom } });
  }
);

function needingName(meetUxV2: boolean) {
  const value = model({ ended: false }) as unknown as {
    meetUxV2: boolean;
    formsTurnstileSiteKey: string;
    access: { needsDisplayName: boolean; suggestedDisplayName: string };
  };
  value.meetUxV2 = meetUxV2;
  value.formsTurnstileSiteKey = 'site-key';
  value.access.needsDisplayName = true;
  value.access.suggestedDisplayName = 'Linh';
  return value as unknown as Parameters<typeof RoomView>[0]['model'];
}

test('keeps the separate name step while the redesigned join flow is off', () => {
  const view = RoomView({ model: needingName(false) });
  expect(findByType(view, mocks.nameForm)).toHaveLength(1);
  expect(findByType(view, mocks.shell)).toHaveLength(0);
});

test.each([true, false])(
  'lets only the host rename before joining (host: %s)',
  (isHost) => {
    const [shell] = findByType(
      RoomView({ model: model({ ended: false }, isHost) }),
      mocks.shell
    );
    expect(shell?.props).toMatchObject({ canRename: isHost });
  }
);

test('asks for the name on the pre-join stage when the redesigned flow is on', () => {
  const view = RoomView({ model: needingName(true) });
  expect(findByType(view, mocks.nameForm)).toHaveLength(0);
  const [shell] = findByType(view, mocks.shell);
  expect(shell?.props).toMatchObject({
    meetUxV2: true,
    nameSetup: { initialName: 'Linh', siteKey: 'site-key' },
  });
});

test('passes the redesigned flag to the live call without a name step', () => {
  const value = model({ ended: false }) as unknown as { meetUxV2: boolean };
  value.meetUxV2 = true;
  const [shell] = findByType(
    RoomView({
      model: value as unknown as Parameters<typeof RoomView>[0]['model'],
    }),
    mocks.shell
  );
  expect(shell?.props).toMatchObject({ meetUxV2: true });
  expect(
    (shell?.props as { nameSetup?: unknown } | undefined)?.nameSetup
  ).toBeUndefined();
});

test('renders the shared calm coverage notice on the ended route', async () => {
  const policy = { ended: true, canReadNotes: true };
  const [view] = findByType(RoomView({ model: model(policy) }), mocks.ended);
  if (!view) throw new Error('Expected the ended reader');
  const props = (view.props as { notes: ReactElement<Record<string, unknown>> })
    .notes.props;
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
