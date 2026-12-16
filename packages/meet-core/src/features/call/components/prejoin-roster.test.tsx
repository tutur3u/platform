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
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { MeetRealtimePresence } from '@tuturuuu/realtime/meet';
import messages from '../../../../../../apps/meet/messages/en.json';
import { collectCallNotices } from '../lib/call-notifications';
import { type CallState, INITIAL_CALL_STATE } from '../lib/call-state';
import { optimisticMeetings } from '../prejoin/optimistic-meeting';

/**
 * Rendering the call shell opens the realtime session. The room announces
 * that session on every other participant's roster and as a join notice.
 */
const room = vi.hoisted(() => {
  let opened = false;
  return {
    opened: () => opened,
    open: () => {
      opened = true;
    },
    reset: () => {
      opened = false;
    },
  };
});

const mocks = vi.hoisted(() => ({
  token: vi.fn(),
  push: vi.fn(),
}));

vi.mock('@tuturuuu/internal-api', () => ({
  createMeetCallRealtimeToken: mocks.token,
  InternalApiError: class extends Error {},
}));
vi.mock('next/dynamic', () => ({
  default: () =>
    function RoomSession() {
      room.open();
      return <div data-testid="room-session" />;
    },
}));
vi.mock('next/link', () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/r/abc',
  useRouter: () => ({ push: mocks.push, refresh: vi.fn() }),
}));
vi.mock('./call-shell', () => ({ ConnectedCallShell: () => null }));

import { CallShell } from './device-session-gate';

const call = messages.meet.call;
const session = {
  token: 'token',
  realtimeUrl: 'wss://realtime.example',
  requiresDeviceChoice: false,
};
const memberId = 'member-2';

function hostView(memberJoined: boolean): CallState {
  const participants: CallState['participants'] = {
    host: { userId: 'host', displayName: 'Host' } as MeetRealtimePresence,
  };
  if (memberJoined)
    participants[memberId] = {
      userId: memberId,
      displayName: 'Linh Tran',
    } as MeetRealtimePresence;
  return {
    ...INITIAL_CALL_STATE,
    admission: 'admitted',
    role: 'host',
    selfUserId: 'host',
    participants,
  };
}

function seenByHost() {
  const before = hostView(false);
  const seen = room.opened() ? hostView(true) : before;
  return {
    count: Object.keys(seen.participants).length,
    present: memberId in seen.participants,
    notices: collectCallNotices(before, seen).filter(
      (notice) => notice.kind === 'joined'
    ),
  };
}

function gate(props: Partial<Parameters<typeof CallShell>[0]> = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const view = render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <NuqsTestingAdapter hasMemory>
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
        </NuqsTestingAdapter>
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  return { client, ...view };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

afterEach(() => {
  cleanup();
  room.reset();
  mocks.token.mockReset();
  optimisticMeetings.clear();
  sessionStorage.clear();
});

it('keeps a prejoin member off the roster and join notices until they confirm', async () => {
  const pending = deferred<typeof session>();
  mocks.token.mockImplementation(() => pending.promise);
  const { client } = gate();
  expect(screen.getByRole('button', { name: call.join_now })).toHaveProperty(
    'disabled',
    false
  );
  expect(room.opened()).toBe(false);

  await act(async () => {
    pending.resolve(session);
  });
  await waitFor(() => {
    expect(
      client
        .getQueryCache()
        .getAll()
        .some((query) => query.state.status === 'success')
    ).toBe(true);
  });

  // The session is ready and Join is still the next step. Opening the room
  // shell here would already have put this client on the roster.
  expect(seenByHost()).toEqual({ count: 1, present: false, notices: [] });
  expect(screen.queryByTestId('room-session')).toBeNull();
  expect(screen.getByRole('button', { name: call.join_now })).toHaveProperty(
    'disabled',
    false
  );

  fireEvent.click(screen.getByRole('button', { name: call.join_now }));
  await waitFor(() => expect(room.opened()).toBe(true));
  expect(screen.getByTestId('room-session')).toBeTruthy();
  expect(seenByHost()).toEqual({
    count: 2,
    present: true,
    notices: [{ id: `join:${memberId}`, kind: 'joined', name: 'Linh Tran' }],
  });
});

it('opens the room for a Join pressed before the session exists', async () => {
  const pending = deferred<typeof session>();
  mocks.token.mockImplementation(() => pending.promise);
  const { client } = gate();
  fireEvent.click(screen.getByRole('button', { name: call.join_now }));
  expect(room.opened()).toBe(false);
  expect(seenByHost().notices).toEqual([]);

  await act(async () => {
    pending.resolve(session);
  });
  await waitFor(() => {
    expect(
      client
        .getQueryCache()
        .getAll()
        .some((query) => query.state.status === 'success')
    ).toBe(true);
  });
  await waitFor(() => expect(room.opened()).toBe(true));
  expect(seenByHost().present).toBe(true);
  expect(seenByHost().notices.map((notice) => notice.kind)).toEqual(['joined']);
});

it('keeps a Meetings-page Join on the fast path once the session is ready', async () => {
  const attempt = optimisticMeetings.begin({
    title: 'Weekly sync',
    displayName: 'Linh Tran',
    leaveHref: '/ws/meetings',
  });
  optimisticMeetings.update(attempt, {
    status: { kind: 'created', meetingId: 'meeting', code: 'code' },
    joinRequested: true,
  });
  const pending = deferred<typeof session>();
  mocks.token.mockImplementation(() => pending.promise);
  const { client } = gate();
  expect(room.opened()).toBe(false);

  await act(async () => {
    pending.resolve(session);
  });
  await waitFor(() => {
    expect(
      client
        .getQueryCache()
        .getAll()
        .some((query) => query.state.status === 'success')
    ).toBe(true);
  });
  await waitFor(() => expect(room.opened()).toBe(true));
  expect(seenByHost().notices.map((notice) => notice.kind)).toEqual(['joined']);
});

it('still opens a guest admission session without another Join press', async () => {
  const pending = deferred<typeof session>();
  mocks.token.mockImplementation(() => pending.promise);
  const { client } = gate({ requiresAccount: true });
  expect(room.opened()).toBe(false);

  await act(async () => {
    pending.resolve(session);
  });
  await waitFor(() => {
    expect(
      client
        .getQueryCache()
        .getAll()
        .some((query) => query.state.status === 'success')
    ).toBe(true);
  });
  await waitFor(() => expect(room.opened()).toBe(true));
});
