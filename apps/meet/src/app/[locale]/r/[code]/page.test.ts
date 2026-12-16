import { encodeRoomCode } from '@tuturuuu/meet-core/features/call/lib/room-code';
import { WorkspaceVisibilityProvider } from '@tuturuuu/ui/hooks/use-workspace-visibility';
import {
  Children,
  type ComponentProps,
  isValidElement,
  type ReactElement,
} from 'react';
import { assert, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  access: vi.fn(),
  publicInfo: vi.fn(),
  session: vi.fn(),
  policy: vi.fn(),
  guestAccess: vi.fn(),
  guestJoin: vi.fn(),
}));
// The room page imports server-only modules; Vitest runs without the
// react-server condition that makes that import a no-op.
vi.mock('server-only', () => ({}));
vi.mock(
  '@tuturuuu/meet-core/features/live-assistant/server/room-mira-evidence',
  () => ({
    readMiraBoxTickedByDefaultForMeeting: async () => false,
    readOpenMiraAcceptanceRevision: async () => 0,
  })
);
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => ({ value: 'guest-cookie' }) }),
  headers: async () => new Headers(),
}));
vi.mock('@tuturuuu/meet-core/features/call/lib/guest-access', () => ({
  getMeetGuestCallAccess: mocks.guestAccess,
  resolveMeetGuestJoin: mocks.guestJoin,
  meetGuestTurnstileSiteKey: () => 'site-key',
}));
vi.mock(
  '@tuturuuu/meet-core/features/call/server/guest-verification-override',
  () => ({
    resolveMeetGuestVerificationPolicy: async () => ({
      verificationRequired: true,
    }),
  })
);
vi.mock('@tuturuuu/meet-core/features/call/components/guest-join', () => ({
  MeetGuestJoin: () => null,
}));
vi.mock('@tuturuuu/meet-core/features/call/lib/meeting-public-info', () => ({
  getMeetingPublicInfo: mocks.publicInfo,
}));
vi.mock(
  '@tuturuuu/meet-core/features/call/components/meeting-public-invite',
  () => ({
    MeetingPublicInvite: () => null,
    AccountRequiredInvite: () => null,
  })
);
vi.mock('@tuturuuu/meet-core/features/meeting-ai/server/room-access', () => ({
  readMeetingRoomPolicy: mocks.policy,
}));
vi.mock('@tuturuuu/meet-core/features/call/components/call-ended', () => ({
  CallEnded: () => null,
}));
vi.mock('next/server', () => ({ connection: vi.fn() }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('not-found');
  },
  redirect: (path: string) => {
    throw new Error(`redirect:${path}`);
  },
}));
vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => key,
}));
vi.mock(
  '@tuturuuu/meet-core/features/call/components/participant-name-form',
  () => ({
    ParticipantNameForm: () => null,
  })
);
vi.mock(
  '@tuturuuu/meet-core/features/call/components/device-session-gate',
  () => ({
    CallShell: () => null,
  })
);
vi.mock('@tuturuuu/meet-core/features/call/lib/call-session', () => ({
  getMeetCallSession: mocks.session,
}));
vi.mock('@tuturuuu/meet-core/features/call/lib/call-access', () => ({
  getMeetCallAccess: mocks.access,
  MeetCallAccessError: class extends Error {
    constructor(
      public status: number,
      message: string
    ) {
      super(message);
    }
  },
}));

import { CallShell } from '@tuturuuu/meet-core/features/call/components/device-session-gate';
import { MeetSettingsProvider } from '@tuturuuu/meet-core/features/meet-settings/open-settings';
import { AccountRequiredInvite } from '@tuturuuu/meet-core/features/call/components/meeting-public-invite';
import { MeetCallAccessError } from '@tuturuuu/meet-core/features/call/lib/call-access';
import { RoomUnavailable } from '@tuturuuu/meet-core/features/call/components/room-unavailable';
import { ScenarioRoomProvider } from '@tuturuuu/meet-core/features/call/scenario-room/scenario-room-context';
import SharedRoomPage from '@tuturuuu/meet-core/routes/[locale]/r/[code]/page.tsx';
import RoomPage from './page';

const id = '00000000-0000-4000-8000-000000000001';
const code = encodeRoomCode(id);
const actorId = '00000000-0000-4000-8000-000000000002';
function scenarioScope(result: Awaited<ReturnType<typeof RoomPage>>) {
  return Children.toArray(result.props.children)
    .filter(isValidElement)
    .find((child) => child.type === ScenarioRoomProvider) as
    | ReactElement<ComponentProps<typeof ScenarioRoomProvider>>
    | undefined;
}
function callResult(result: Awaited<ReturnType<typeof RoomPage>>) {
  if (result.type === WorkspaceVisibilityProvider) {
    expect(result.props.actorId).toBe(actorId);
    const scope = scenarioScope(result);
    const children = scope ? scope.props.children : result.props.children;
    if (isValidElement(children) && children.type === MeetSettingsProvider)
      return (children.props as { children: typeof result }).children;
    if (!Array.isArray(children)) return children as typeof result;
    const call = Children.toArray(children)
      .filter(isValidElement)
      .find((child) => child.type === CallShell);
    assert(call, 'Expected the call shell inside the visibility provider');
    return call;
  }
  return result;
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.guestAccess.mockResolvedValue(null);
  mocks.guestJoin.mockResolvedValue({ kind: 'unavailable' });
  mocks.publicInfo.mockResolvedValue(null);
  mocks.policy.mockResolvedValue({ ended: false, canReadNotes: false });
  mocks.access.mockResolvedValue({
    user: { id: actorId, email: 'guest@example.com' },
    meeting: { id, ws_id: id, name: 'Invited call' },
    isHost: false,
    canReadWorkspace: false,
    admission: 'lobby',
    displayName: 'Guest Display Name',
    workspaceSlug: 'workspace',
  });
  mocks.session.mockResolvedValue({
    displayName: 'Guest',
    token: 'test-token',
    realtimeUrl: 'wss://meet.example',
  });
});

it('renders the invited call for a non-member after sign-in', async () => {
  const result = callResult(
    await RoomPage({
      params: Promise.resolve({ code, locale: 'en' }),
    })
  );
  expect(result.props).toMatchObject({
    meetingId: id,
    meetingName: 'Invited call',
    canReadWorkspace: false,
    leaveHref: '/',
    meetingAiSettings: true,
  });
  expect(mocks.session).not.toHaveBeenCalled();
  expect(result.props.defaultDisplayName).toBe('Guest Display Name');
  expect(result.props.canRename).toBe(false);
});

it('keeps meeting AI settings off in the shared page that Parley renders', async () => {
  // Parley renders the shared page without the flag; only Meet's route sets it.
  const result = callResult(
    await SharedRoomPage({ params: Promise.resolve({ code, locale: 'en' }) })
  );
  expect(result.props.meetingAiSettings).toBe(false);
});

it('leaves a personal workspace call through its canonical URL', async () => {
  mocks.access.mockResolvedValue({
    user: { id: actorId },
    meeting: { id, ws_id: id },
    isHost: true,
    canReadWorkspace: true,
    admission: 'open',
    displayName: 'Host',
    workspaceSlug: 'personal',
  });
  const result = callResult(
    await RoomPage({
      params: Promise.resolve({ code, locale: 'en' }),
    })
  );
  expect(result.props.leaveHref).toBe(`/personal/meetings/${id}?view=details`);
  expect(result.props.canRename).toBe(true);
});

it.each(['en', 'vi'])(
  'preserves the localized invite through sign-in: %s',
  async (locale) => {
    mocks.access.mockRejectedValue(
      new MeetCallAccessError(401, 'Sign in to join')
    );
    const target = `${locale === 'en' ? '' : '/vi'}/r/${code}`;
    const page = await RoomPage({ params: Promise.resolve({ code, locale }) });
    expect(page.type).toBe(AccountRequiredInvite);
    expect(page.props.returnTo).toBe(target);
  }
);

it('does not turn a forbidden invite into an unrelated home-page redirect', async () => {
  mocks.access.mockRejectedValue(
    new MeetCallAccessError(403, 'Guest access unavailable')
  );
  await expect(
    RoomPage({ params: Promise.resolve({ code, locale: 'en' }) })
  ).rejects.toThrow('not-found');
});

it('returns workspace guests to home without opening the meeting archive', async () => {
  mocks.access.mockResolvedValue({
    user: { id: actorId },
    meeting: { id, ws_id: id },
    isHost: false,
    canReadWorkspace: false,
    admission: 'open',
    displayName: 'Collaborator',
    workspaceSlug: 'internal',
  });
  const result = callResult(
    await RoomPage({
      params: Promise.resolve({ code, locale: 'en' }),
    })
  );
  expect(result.props.leaveHref).toBe('/');
});

it('asks for a missing name before creating the realtime session', async () => {
  mocks.access.mockResolvedValue({
    user: { id: actorId },
    meeting: { id, ws_id: id, name: 'Invited call' },
    canReadWorkspace: false,
    needsDisplayName: true,
  });
  const result = callResult(
    await RoomPage({
      params: Promise.resolve({ code, locale: 'en' }),
    })
  );
  expect(result.props).toMatchObject({
    meetingName: 'Invited call',
    leaveHref: '/',
  });
  expect(mocks.session).not.toHaveBeenCalled();
});

it('renders a closed room without starting a call or requesting a profile name', async () => {
  mocks.access.mockResolvedValue({
    ...(await mocks.access()),
    needsDisplayName: true,
  });
  mocks.policy.mockResolvedValue({ ended: true, canReadNotes: false });
  const result = callResult(
    await RoomPage({
      params: Promise.resolve({ code, locale: 'en' }),
    })
  );
  expect(result.props).toMatchObject({ canReadNotes: false, canManage: false });
  expect(mocks.session).not.toHaveBeenCalled();
});

it('opens an authorized ended-room notes deep link without joining', async () => {
  mocks.policy.mockResolvedValue({ ended: true, canReadNotes: true });
  const result = callResult(
    await RoomPage({
      params: Promise.resolve({ code, locale: 'en' }),
      searchParams: Promise.resolve({ notes: '1' }),
    })
  );
  expect(result.props).toMatchObject({ canReadNotes: true });
  expect(mocks.session).not.toHaveBeenCalled();
});

it('renders only opted-in public details before sign-in without granting room access', async () => {
  mocks.access.mockRejectedValue(new MeetCallAccessError(401, 'Sign in'));
  const info = {
    title: 'Public demo',
    scheduledAt: '2026-09-15T12:00:00Z',
    ended: false,
  };
  mocks.publicInfo.mockResolvedValue(info);
  const result = callResult(
    await RoomPage({
      params: Promise.resolve({ code, locale: 'vi' }),
    })
  );
  expect(result.props).toEqual({ info, returnTo: `/vi/r/${code}` });
  expect(mocks.session).not.toHaveBeenCalled();
});

it('offers guest join without an account only when the gates allow it', async () => {
  mocks.access.mockRejectedValue(new MeetCallAccessError(401, 'Sign in'));
  mocks.guestJoin.mockResolvedValue({ kind: 'available', meeting: {} });
  const result = await RoomPage({
    params: Promise.resolve({ code, locale: 'en' }),
  });
  expect(result.props).toMatchObject({
    meetingId: id,
    siteKey: 'site-key',
    returnTo: `/r/${code}`,
    miraBoxTickedByDefault: false,
    miraAcceptanceRevision: 0,
  });
  expect(mocks.session).not.toHaveBeenCalled();
});

it('opens the call for a verified guest cookie in the lobby only', async () => {
  mocks.access.mockRejectedValue(new MeetCallAccessError(401, 'Sign in'));
  mocks.guestAccess.mockResolvedValue({
    guest: true,
    user: { id: actorId },
    meeting: { id, ws_id: id, name: 'Invited call' },
    isHost: false,
    canReadWorkspace: false,
    admission: 'lobby',
    displayName: 'Hà My',
    needsDisplayName: false,
    workspaceSlug: null,
  });
  const result = callResult(
    await RoomPage({ params: Promise.resolve({ code, locale: 'en' }) })
  );
  expect(mocks.guestAccess).toHaveBeenCalledWith(
    id,
    'guest-cookie',
    expect.any(Headers)
  );
  expect(result.props).toMatchObject({
    accountId: actorId,
    canReadWorkspace: false,
    defaultDisplayName: 'Hà My',
    leaveHref: '/',
  });
});

it('INV-09: renders the sanitized unavailable page on a 503 access outage', async () => {
  mocks.access.mockRejectedValue(
    new MeetCallAccessError(503, 'Scenario access unavailable')
  );
  const result = await RoomPage({
    params: Promise.resolve({ code, locale: 'vi' }),
  });
  expect(result.type).toBe(RoomUnavailable);
  expect(result.props).toEqual({ returnTo: `/vi/r/${code}` });
  expect(mocks.publicInfo).not.toHaveBeenCalled();
  expect(mocks.policy).not.toHaveBeenCalled();
});

it('INV-26: passes a dedicated room’s scenario state to the call and keeps attendee notes closed', async () => {
  mocks.access.mockResolvedValue({
    ...(await mocks.access()),
    scenarioRoom: true,
    scenarioSessionMode: 'dedicated',
  });
  mocks.policy.mockResolvedValue({ ended: false, canReadNotes: true });
  const result = await RoomPage({
    params: Promise.resolve({ code, locale: 'en' }),
  });
  expect(scenarioScope(result)?.props).toMatchObject({
    scenarioRoom: true,
    scenarioSessionMode: 'dedicated',
    isHost: false,
    canReadNotes: false,
  });
});
