// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { NuqsTestingAdapter } from 'nuqs/adapters/testing';
import { type ReactNode, StrictMode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';

const mocks = vi.hoisted(() => ({
  token: vi.fn(async () => ({
    token: 'token',
    realtimeUrl: 'wss://realtime.example',
    requiresDeviceChoice: false,
  })),
  rename: vi.fn(async (_id: string, name: string) => ({ name })),
  toast: vi.fn(),
}));
vi.mock('@tuturuuu/internal-api', () => ({
  createMeetCallRealtimeToken: mocks.token,
  renameMeetCall: mocks.rename,
  InternalApiError: class extends Error {},
}));
vi.mock('@tuturuuu/ui/sonner', () => ({ toast: { error: mocks.toast } }));
/** The call shell, which opens the realtime session when it renders. */
vi.mock('next/dynamic', () => ({
  default: () =>
    function RoomSession({ meetingName }: { meetingName: string }) {
      return <div data-testid="room-session">{meetingName}</div>;
    },
}));
vi.mock('next/link', () => ({
  default: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/r/abc',
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('./call-shell', () => ({ ConnectedCallShell: () => null }));

import { OptimisticMeetingLobby } from '../prejoin/optimistic-meeting-lobby';
import {
  optimisticMeetings,
  useOptimisticMeeting,
} from '../prejoin/optimistic-meeting';
import { CallShell } from './device-session-gate';

const call = messages.meet.call;

function Room(props: Partial<Parameters<typeof CallShell>[0]>) {
  return (
    <CallShell
      accountId="account"
      defaultDisplayName="Linh Tran"
      leaveHref="/home"
      meetingId="meeting"
      meetingName="Weekly sync"
      wsId="ws"
      meetUxV2
      {...props}
    />
  );
}

function show(children: ReactNode, strict = false) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const tree = (content: ReactNode) => (
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <NuqsTestingAdapter hasMemory>
          {strict ? <StrictMode>{content}</StrictMode> : content}
        </NuqsTestingAdapter>
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  const view = render(tree(children));
  return { next: (content: ReactNode) => view.rerender(tree(content)) };
}

const titleField = () =>
  screen.getByRole<HTMLInputElement>('textbox', { name: call.meeting_title });

function nameIt(title: string) {
  fireEvent.change(titleField(), { target: { value: title } });
  fireEvent.blur(titleField());
}

/** A meeting just created from the Meetings page. */
function startInstant() {
  const attempt = optimisticMeetings.begin({
    title: "Linh's meeting",
    displayName: 'Linh Tran',
    leaveHref: '/ws/meetings',
  });
  optimisticMeetings.update(attempt, {
    status: { kind: 'created', meetingId: 'meeting', code: 'code' },
  });
  optimisticMeetings.read()?.title.attach('meeting', "Linh's meeting");
}

function Loading() {
  const entry = useOptimisticMeeting();
  return entry ? (
    <OptimisticMeetingLobby entry={entry} onBack={vi.fn()} onRetry={vi.fn()} />
  ) : null;
}

afterEach(() => {
  cleanup();
  optimisticMeetings.clear();
  sessionStorage.clear();
  vi.clearAllMocks();
});

it.each([
  ['a host opening the meeting link', { canRename: true }, () => {}],
  ['whoever just started the meeting', {}, startInstant],
])('lets %s rename it before Join', async (_case, props, before) => {
  before();
  show(<Room {...props} />);
  await waitFor(() => expect(mocks.token).toHaveBeenCalled());
  nameIt('  Planning ');
  await waitFor(() =>
    expect(mocks.rename).toHaveBeenCalledExactlyOnceWith('meeting', 'Planning')
  );
  // Renaming does not put the host in the room.
  expect(screen.queryByTestId('room-session')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: call.join_now }));
  expect((await screen.findByTestId('room-session')).textContent).toBe(
    'Planning'
  );
});

it.each([
  ['a member who does not host it', { canRename: false }],
  ['a guest', { canRename: true, requiresAccount: true }],
])('shows the title as a heading to %s', (_case, props) => {
  mocks.token.mockImplementationOnce(() => new Promise(() => {}));
  show(<Room {...props} />);
  expect(screen.getByRole('heading', { name: 'Weekly sync' })).toBeTruthy();
  expect(
    screen.queryByRole('textbox', { name: call.meeting_title })
  ).toBeNull();
});

it('puts the saved title back and says so when the rename fails', async () => {
  mocks.rename.mockRejectedValueOnce(new Error('offline'));
  show(<Room canRename />);
  nameIt('Planning');
  await waitFor(() =>
    expect(mocks.toast).toHaveBeenCalledExactlyOnceWith(call.title_save_failed)
  );
  expect(titleField().value).toBe('Weekly sync');
});

it.each([
  ['', false],
  [' in StrictMode', true],
])(
  'keeps the text, caret and focus while the room page takes over%s',
  async (_case, strict) => {
    startInstant();
    const { next } = show(<Loading />, strict);
    act(() => titleField().focus());
    fireEvent.change(titleField(), { target: { value: 'Plan for Monday' } });
    act(() => titleField().setSelectionRange(4, 4));
    fireEvent.select(titleField());
    const loading = titleField();
    // The room's loading screen remounts the stage before the room page does.
    next(<Loading key="route" />);
    expect(titleField()).not.toBe(loading);
    next(<Room />);
    const field = titleField();
    expect(field).not.toBe(loading);
    expect(field.value).toBe('Plan for Monday');
    expect(document.activeElement).toBe(field);
    expect([field.selectionStart, field.selectionEnd]).toEqual([4, 4]);
    expect(mocks.rename).not.toHaveBeenCalled();
    fireEvent.keyDown(field, { key: 'Enter' });
    await waitFor(() =>
      expect(mocks.rename).toHaveBeenCalledExactlyOnceWith(
        'meeting',
        'Plan for Monday'
      )
    );
  }
);
