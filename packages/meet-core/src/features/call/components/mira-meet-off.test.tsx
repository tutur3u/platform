// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import vietnamese from '../../../../../../apps/meet/messages/vi.json';
import {
  clearLiveSession,
  type LiveSessionControls,
  publishLiveSession,
} from '../../live-assistant/live-session-store';

const api = vi.hoisted(() => ({
  readPolicy: vi.fn(),
  readRoom: vi.fn(),
  share: vi.fn(),
  toast: vi.fn(),
}));
vi.mock('@tuturuuu/internal-api', () => ({
  askPersonalMeetAssistant: vi.fn(),
  readPrivateMiraPolicy: api.readPolicy,
  setPrivateMiraChoice: vi.fn(),
  setPrivateMiraShare: api.share,
  readRoomMiraConsent: api.readRoom,
  setRoomMiraChoice: vi.fn(),
  confirmMeetMiraAccount: vi.fn(),
  readMeetTranscriptConsent: vi.fn(async () => ({ available: false })),
}));
vi.mock('@tuturuuu/internal-api/workspace-configs', () => ({
  getMiraAudienceAttestation: vi.fn(),
  updateMiraAudienceAttestation: vi.fn(),
}));
vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: Object.assign(api.toast, {
    error: api.toast,
    message: api.toast,
    success: api.toast,
  }),
}));
vi.mock('../prejoin/prejoin-context', async (original) => ({
  ...(await original<typeof import('../prejoin/prejoin-context')>()),
  useMeetUxV2: () => true,
}));
vi.mock('./mira-profile', () => ({
  MiraProfile: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  MiraAvatar: () => <span />,
}));

import { PersonalChat } from './personal-chat';
import { RoomMiraNotice } from './room-mira-notice';

const live = messages.meet.live;
const permissions = messages.meet.call.miraEverywhere.permissions;

/** The Meet AI deployment switch is on: what the server answers. */
const offPolicy = {
  accountId: 'actor',
  version: 'v',
  choice: null,
  available: false,
  unavailableReason: 'deployment',
  privateShare: { enabled: false, revision: 0 },
};

let published: LiveSessionControls | undefined;
function publishSession(status: 'idle' | 'listening' = 'idle') {
  const controls: LiveSessionControls = {
    start: vi.fn(async () => {}),
    send: vi.fn(),
    stop: vi.fn(async () => {}),
    decide: vi.fn(async () => {}),
    openConsent: vi.fn(),
  };
  published = controls;
  act(() =>
    publishLiveSession({
      meetingId: 'room',
      accountId: 'actor',
      status,
      mode: 'personal',
      transcript: [],
      reviews: [],
      error: undefined,
      accepted: false,
      audioSuppressed: false,
      meetingMicOn: false,
      controls,
    })
  );
  return controls;
}

function wrap(children: React.ReactNode, locale: 'en' | 'vi' = 'en') {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider
        locale={locale}
        messages={locale === 'en' ? messages : vietnamese}
      >
        {children}
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(() => {
  cleanup();
  if (published) {
    const controls = published;
    act(() => clearLiveSession(controls));
  }
  published = undefined;
});

it('says plainly that Mira is off for Meet instead of a composer, errors or Unavailable rows', async () => {
  api.readPolicy.mockResolvedValue(offPolicy);
  publishSession();
  wrap(<PersonalChat meetingId="room" accountId="actor" onShare={vi.fn()} />);
  expect(await screen.findByText(live.off_for_meet)).toBeTruthy();
  // Nothing to type into, toggle or retry while the switch is on.
  expect(
    screen.queryByRole('textbox', { name: messages.meet.call.personal_chat })
  ).toBeNull();
  expect(screen.queryByRole('switch')).toBeNull();
  expect(screen.queryByText(permissions.title)).toBeNull();
  expect(screen.queryByText('Unavailable')).toBeNull();
  expect(screen.queryByText(permissions.failed)).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(api.share).not.toHaveBeenCalled();
  expect(api.toast).not.toHaveBeenCalled();
});

it('states the off line in Vietnamese too', async () => {
  api.readPolicy.mockResolvedValue(offPolicy);
  publishSession();
  wrap(
    <PersonalChat meetingId="room" accountId="actor" onShare={vi.fn()} />,
    'vi'
  );
  expect(
    await screen.findByText(vietnamese.meet.live.off_for_meet)
  ).toBeTruthy();
});

it('keeps a capability the server did not report out of the info popover rather than calling it Unavailable', async () => {
  api.readPolicy.mockResolvedValue({
    ...offPolicy,
    available: true,
    unavailableReason: undefined,
  });
  publishSession();
  wrap(<PersonalChat meetingId="room" accountId="actor" onShare={vi.fn()} />);
  fireEvent.click(
    await screen.findByRole('button', {
      name: messages.meet.call.miraEverywhere.tutor.assistant.info,
    })
  );
  await screen.findByText(messages.meet.mira_adults.notice);
  for (const label of [
    permissions.draft,
    permissions.editDocs,
    permissions.suggestCode,
  ])
    expect(screen.queryByText(label)).toBeNull();
  expect(screen.queryByText('Unavailable')).toBeNull();
});

it('says in the Mira popover that Mira is off for Meet, with nothing to open', async () => {
  api.readRoom.mockResolvedValue({ available: false, off: 'deployment' });
  publishSession();
  wrap(<RoomMiraNotice meetingId="room" accountId="actor" />);
  const control = await screen.findByRole('button', { name: live.title });
  fireEvent.click(control);
  await waitFor(() => expect(api.readRoom).toHaveBeenCalled());
  const popover = await screen.findByRole('dialog', { name: live.title });
  expect(within(popover).getByText(live.off_for_meet)).toBeTruthy();
  // The control itself says so to screen readers too.
  expect(control.getAttribute('aria-describedby')).toBeTruthy();
  expect(screen.queryByRole('button', { name: live.open_private })).toBeNull();
  expect(api.toast).not.toHaveBeenCalled();
});

it('keeps a share that is already on stoppable while Mira is off for Meet', async () => {
  api.readPolicy.mockResolvedValue({
    ...offPolicy,
    privateShare: { enabled: true, revision: 3 },
  });
  api.share.mockResolvedValue({ enabled: false, revision: 4 });
  publishSession();
  wrap(<PersonalChat meetingId="room" accountId="actor" onShare={vi.fn()} />);
  expect(await screen.findByText(live.off_for_meet)).toBeTruthy();
  fireEvent.click(
    await screen.findByRole('button', { name: permissions.stopSharing })
  );
  await waitFor(() =>
    expect(api.share).toHaveBeenCalledWith('room', false, 'actor')
  );
  expect(screen.queryByRole('switch')).toBeNull();
});

it('keeps Stop for a private session that is still running when Mira is turned off', async () => {
  api.readPolicy.mockResolvedValue(offPolicy);
  publishSession();
  wrap(<PersonalChat meetingId="room" accountId="actor" onShare={vi.fn()} />);
  expect(await screen.findByText(live.off_for_meet)).toBeTruthy();
  const controls = publishSession('listening');
  fireEvent.click(await screen.findByRole('button', { name: live.stop }));
  expect(controls.stop).toHaveBeenCalled();
  expect(screen.queryByText(live.off_for_meet)).toBeNull();
});
