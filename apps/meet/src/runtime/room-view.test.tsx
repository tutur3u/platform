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
    initialShowNotes: true,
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
