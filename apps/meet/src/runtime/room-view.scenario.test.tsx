import type { ReactElement, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  ended: vi.fn(() => null),
  shell: vi.fn(() => null),
  invite: vi.fn(() => null),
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
vi.mock('@tuturuuu/ui/hooks/use-workspace-visibility', () => ({
  WorkspaceVisibilityProvider: ({ children }: { children: ReactNode }) =>
    children,
}));
vi.mock('@/features/meeting-notes/meeting-notes-section', () => ({
  MeetingNotesSection: () => null,
}));
vi.mock('./public-invite-view', () => ({
  AccountRequiredInvite: mocks.invite,
  MeetingPublicInvite: () => null,
}));

import { RoomUnavailable } from '@tuturuuu/meet-core/features/call/components/room-unavailable';
import { ScenarioRoomProvider } from '@tuturuuu/meet-core/features/call/scenario-room/scenario-room-context';
import { RoomView } from './room-view';

type Model = Parameters<typeof RoomView>[0]['model'];

type Found = ReactElement<{ children?: ReactNode }>;
function findByType(node: ReactNode, type: unknown): Found[] {
  if (Array.isArray(node)) return node.flatMap((n) => findByType(n, type));
  if (!node || typeof node !== 'object' || !('props' in node)) return [];
  const element = node as ReactElement<{ children?: ReactNode }>;
  return [
    ...(element.type === type ? [element] : []),
    ...findByType(element.props.children, type),
  ];
}

beforeEach(() => vi.clearAllMocks());

test('INV-09: a 503 room model renders the sanitized unavailable page', () => {
  const view = RoomView({
    model: {
      kind: 'account-required',
      roomUnavailable: true,
      returnTo: '/vi/r/abc123',
      meta: { title: 'Meeting' },
      // Nothing the outage page reads may name the room.
      meetingTitle: 'Weekly sync',
    } as unknown as Model,
  });
  expect((view as ReactElement).type).toBe(RoomUnavailable);
  const html = renderToStaticMarkup(view as ReactElement);
  expect(html).toContain('unavailable_title');
  expect(html).toContain(encodeURIComponent('/vi/r/abc123'));
  for (const leak of ['Weekly sync', 'Supplier', '503', 'Scenario access'])
    expect(html).not.toContain(leak);
  expect(mocks.invite).not.toHaveBeenCalled();
});

test('INV-09: an ordinary account-required model keeps the private invite', () => {
  const view = RoomView({
    model: { kind: 'account-required', returnTo: '/r/abc' } as Model,
  });
  expect((view as ReactElement).type).toBe(mocks.invite);
});

function roomModel(over: Record<string, unknown>) {
  return {
    kind: 'room',
    access: {
      meeting: { id: 'meeting-1', name: 'Roleplay', ws_id: 'ws-1' },
      user: { id: 'viewer-id' },
      isHost: false,
      canReadWorkspace: false,
      workspaceSlug: 'personal',
    },
    policy: { ended: false, canReadNotes: false },
    scenarioRoom: true,
    scenarioSessionMode: 'dedicated',
    scenarioActive: true,
    ...over,
  } as unknown as Model;
}

test('INV-26: the live call and the ended screen read the scenario state from the page model', () => {
  const live = RoomView({ model: roomModel({}) });
  const [provider] = findByType(live, ScenarioRoomProvider);
  expect(provider?.props).toMatchObject({
    scenarioRoom: true,
    scenarioSessionMode: 'dedicated',
    isHost: false,
    canReadNotes: false,
  });
  expect(findByType(provider?.props.children, mocks.shell)).toHaveLength(1);

  const ended = RoomView({
    model: roomModel({
      scenarioRoom: false,
      scenarioSessionMode: 'activity',
      policy: { ended: true, canReadNotes: true },
    }),
  });
  const [endedProvider] = findByType(ended, ScenarioRoomProvider);
  expect(endedProvider?.props).toMatchObject({
    scenarioRoom: false,
    scenarioSessionMode: 'activity',
    canReadNotes: true,
  });
  expect(findByType(endedProvider?.props.children, mocks.ended)).toHaveLength(
    1
  );
});
