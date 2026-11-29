// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import type {
  MeetRealtimePresence,
  MeetSameRoomAudioGroup,
} from '@tuturuuu/realtime/meet';
import { TooltipProvider } from '@tuturuuu/ui/tooltip';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import enMessages from '../../../../../../apps/meet/messages/en.json';
import viMessages from '../../../../../../apps/meet/messages/vi.json';
import type { useSharedRoomAudio } from '../hooks/use-shared-room-audio';
import { SharedAudioControl } from './shared-audio-control';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const participants: Record<string, MeetRealtimePresence> = {
  alice: {
    userId: 'alice',
    displayName: 'Alice',
    joinedAt: '2026-11-29T03:00:00.000Z',
    lastSeenAt: '2026-11-29T03:00:00.000Z',
    role: 'host',
    media: { audioEnabled: true, videoEnabled: false, screenEnabled: false },
  },
  bob: {
    userId: 'bob',
    displayName: 'Bob',
    joinedAt: '2026-11-29T03:01:00.000Z',
    lastSeenAt: '2026-11-29T03:01:00.000Z',
    role: 'speaker',
    media: { audioEnabled: false, videoEnabled: false, screenEnabled: false },
  },
};

function makeAudio(
  overrides: Partial<ReturnType<typeof useSharedRoomAudio>> = {}
): ReturnType<typeof useSharedRoomAudio> {
  return {
    mode: 'own',
    open: true,
    automaticSuggestion: false,
    setOpen: vi.fn(),
    prepareJoin: vi.fn(() => true),
    share: vi.fn(async () => undefined),
    useOwnMicrophone: vi.fn(async () => undefined),
    shared: false,
    microphonePaused: false,
    sameRoomGroupsEnabled: false,
    sameRoomMembership: 'none',
    sameRoomGroup: null,
    availableGroups: [],
    lateJoinerPrompt: null,
    failoverNotice: false,
    groupBusy: false,
    groupError: null,
    suppressedMicPublisherIds: new Set<string>(),
    createGroup: vi.fn(async () => ({ ok: true as const })),
    joinGroup: vi.fn(async () => ({ ok: true as const })),
    leaveGroup: vi.fn(async () => ({ ok: true as const })),
    claimPrimary: vi.fn(async () => ({ ok: true as const })),
    flushTelemetry: vi.fn(),
    dismissLateJoinerPrompt: vi.fn(),
    clearGroupError: vi.fn(),
    ...overrides,
  };
}

function renderControl(
  audio: ReturnType<typeof useSharedRoomAudio>,
  locale: 'en' | 'vi' = 'en'
) {
  return render(
    <NextIntlClientProvider
      locale={locale}
      timeZone="UTC"
      messages={locale === 'vi' ? viMessages : enMessages}
    >
      <TooltipProvider>
        <SharedAudioControl
          audio={audio}
          participants={participants}
          selfUserId="bob"
          onShare={vi.fn()}
          onUseMicrophone={vi.fn()}
        />
      </TooltipProvider>
    </NextIntlClientProvider>
  );
}

describe('SharedAudioControl same-room audio UI', () => {
  it('hides same-room group controls when the feature flag is off', () => {
    renderControl(makeAudio({ sameRoomGroupsEnabled: false }));
    expect(screen.queryByText('Start room group')).toBeNull();
    expect(screen.queryByText('Leave group')).toBeNull();
  });

  it('renders the clear late-joiner prompt and joins on one tap', () => {
    const group: MeetSameRoomAudioGroup = {
      code: 'ROOM42',
      primaryUserId: 'alice',
      memberUserIds: ['alice'],
      createdAt: '2026-11-29T03:00:00.000Z',
    };
    const audio = makeAudio({
      sameRoomGroupsEnabled: true,
      lateJoinerPrompt: {
        group,
        peerId: 'alice',
        peerName: 'Alice',
        reason: 'existing-group',
      },
    });
    renderControl(audio, 'en');

    expect(
      screen.getByText('Joining from the same room as Alice?')
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole('button', { name: 'Join same-room group' })
    );
    expect(audio.joinGroup).toHaveBeenCalledWith('ROOM42');
  });

  it('renders the Vietnamese late-joiner prompt cleanly', () => {
    const group: MeetSameRoomAudioGroup = {
      code: 'PHONG42',
      primaryUserId: 'alice',
      memberUserIds: ['alice'],
      createdAt: '2026-11-29T03:00:00.000Z',
    };
    renderControl(
      makeAudio({
        sameRoomGroupsEnabled: true,
        lateJoinerPrompt: {
          group,
          peerId: 'alice',
          peerName: 'Alice',
          reason: 'existing-group',
        },
      }),
      'vi'
    );
    expect(screen.getByText('Tham gia từ cùng phòng với Alice?')).toBeTruthy();
  });

  it('submits manual pairing codes and surfaces validation errors', async () => {
    const audio = makeAudio({
      sameRoomGroupsEnabled: true,
      groupError: 'invalid_code',
    });
    renderControl(audio, 'en');

    const input = screen.getByLabelText('Room pairing code');
    fireEvent.change(input, { target: { value: 'ROOM42' } });
    fireEvent.click(screen.getByRole('button', { name: 'Join' }));
    await waitFor(() => expect(audio.joinGroup).toHaveBeenCalledWith('ROOM42'));
    expect(screen.getByRole('alert').textContent).toContain('6–10 character');
  });

  it('renders active companion state with pairing code and one-tap Leave group', () => {
    const group: MeetSameRoomAudioGroup = {
      code: 'K7M4P2',
      primaryUserId: 'alice',
      memberUserIds: ['alice', 'bob'],
      createdAt: '2026-11-29T03:00:00.000Z',
    };
    const audio = makeAudio({
      sameRoomGroupsEnabled: true,
      sameRoomMembership: 'companion',
      sameRoomGroup: group,
      shared: true,
      microphonePaused: true,
    });
    renderControl(audio, 'en');

    expect(screen.getByText('K7M4P2')).toBeTruthy();
    expect(screen.getByText('Mic & speakers muted')).toBeTruthy();
    const leaveButtons = screen.getAllByRole('button', { name: 'Leave group' });
    expect(leaveButtons.length).toBeGreaterThanOrEqual(1);
    fireEvent.click(leaveButtons[0]!);
    expect(audio.leaveGroup).toHaveBeenCalledOnce();
  });
});
