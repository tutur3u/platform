// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { MeetRoomController } from '../call/lib/room-controller';
import { type LiveSessionSnapshot, useLiveSession } from './live-session-store';

vi.mock('../call/prejoin/prejoin-context', async (original) => ({
  ...(await original<typeof import('../call/prejoin/prejoin-context')>()),
  useMeetUxV2: () => true,
}));
vi.mock('../../runtime', () => ({ MEETING_APP: 'meet' }));
vi.mock('@tuturuuu/internal-api', () => ({ readPrivateMiraPolicy: vi.fn() }));
vi.mock('next-intl', () => ({
  useLocale: () => 'en',
  useTranslations: () =>
    Object.assign((key: string) => key, { rich: (key: string) => key }),
}));
vi.mock('../call/components/mira-profile', () => ({
  MiraAvatar: () => <span />,
}));
// The chat itself is covered by personal-chat-scroll.test.tsx.
vi.mock('../call/components/personal-chat', () => ({
  PersonalChat: () => <div data-testid="private-chat" />,
}));
vi.mock('./use-live-assistant', () => ({
  useLiveAssistant: () => ({
    status: 'idle',
    mode: 'personal',
    transcript: [],
    reviews: [],
    error: undefined,
    start: vi.fn(),
    send: vi.fn(),
    stop: vi.fn(),
    decide: vi.fn(),
  }),
}));

import { MeetLivePanel } from './live-panel';

afterEach(cleanup);

const room = {
  connectionStatus: 'open',
  state: { admission: 'admitted' },
  media: { audioEnabled: false },
  getSelectedDevices: () => ({ audio: '', microphoneRevision: 0 }),
  toggleMicrophone: vi.fn(),
  sendChat: vi.fn(),
} as unknown as MeetRoomController;

let session: LiveSessionSnapshot | null = null;
function SessionProbe() {
  session = useLiveSession('room', 'actor');
  return null;
}

it('opens the private chat as the dialog body that takes its remaining height', () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MeetLivePanel
        room={room}
        accountId="actor"
        meetingId="room"
        outputDeviceId=""
        canManage={false}
        onLeave={vi.fn()}
      />
      <SessionProbe />
    </QueryClientProvider>
  );
  expect(screen.queryByTestId('private-chat')).toBeNull();
  act(() => session?.controls.openConsent());

  const dialog = screen.getByRole('dialog');
  const chat = screen.getByTestId('private-chat');
  const body = chat.parentElement!;
  // The chat sits under the header and takes the remaining space.
  expect(body.parentElement).toBe(dialog);
  expect(body.className.split(' ')).toEqual(
    expect.arrayContaining(['flex', 'min-h-0', 'flex-1', 'flex-col'])
  );
  const header = screen.getByRole('heading', {
    name: 'open_private',
  }).parentElement!;
  expect(
    header.compareDocumentPosition(body) & Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy();
  expect(header.className).toMatch(/\bshrink-0\b/);
  // The dialog is a bounded column that scrolls instead of clipping.
  expect(dialog.className.split(' ')).toEqual(
    expect.arrayContaining(['flex', 'flex-col', 'overflow-y-auto'])
  );
  expect(dialog.className).toMatch(
    /max-h-\[min\(85dvh,calc\(100dvh-10rem\)\)\]/
  );
  expect(dialog.className).not.toMatch(/\boverflow-hidden\b/);
});
