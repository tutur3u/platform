// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';

const MEETING = '10000000-0000-4000-8000-000000000001';
const mocks = vi.hoisted(() => {
  let settle: { resolve: (v: unknown) => void; reject: (e: unknown) => void };
  return {
    create: vi.fn(
      () =>
        new Promise((resolve, reject) => {
          settle = { resolve, reject };
        })
    ),
    settle: () => settle,
    rename: vi.fn(async (_id: string, name: string) => ({ name })),
    push: vi.fn(),
    preload: vi.fn(),
    pathname: '/ws/meetings',
  };
});
vi.mock('@tuturuuu/internal-api', () => ({
  createWorkspaceMeeting: mocks.create,
  renameMeetCall: mocks.rename,
  InternalApiError: class InternalApiError extends Error {
    constructor(readonly status: number) {
      super(`HTTP ${status}`);
    }
  },
}));
vi.mock('next/navigation', () => ({
  usePathname: () => mocks.pathname,
  useRouter: () => ({ push: mocks.push, refresh: vi.fn() }),
}));
vi.mock('./device-session-gate', () => ({ preloadCallShell: mocks.preload }));
vi.mock('../lib/meeting-code-input', () => ({ parseMeetingCode: () => null }));
vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn() },
}));

import { toast } from '@tuturuuu/ui/sonner';
import { encodeRoomCode } from '../lib/room-code';
import { optimisticMeetings } from '../prejoin/optimistic-meeting';
import { MeetingEntry } from './meeting-entry';

const call = messages.meet.call;
const m = messages.meet.meetings;

function show() {
  const onCreated = vi.fn();
  const tree = () => (
    <NextIntlClientProvider locale="en" messages={messages}>
      <MeetingEntry
        canCreate
        hostName="Minh Anh"
        instantLobby={{ displayName: 'Minh Anh' }}
        onCreated={onCreated}
        wsId="ws"
      />
    </NextIntlClientProvider>
  );
  const view = render(tree());
  /** The router moved to `path` while the page stays mounted. */
  const navigate = (path: string) => {
    mocks.pathname = path;
    view.rerender(tree());
  };
  return { onCreated, navigate };
}

afterEach(() => {
  cleanup();
  mocks.pathname = '/ws/meetings';
  optimisticMeetings.clear();
  vi.clearAllMocks();
});

it('shows the pre-join stage on click, before the meeting exists', () => {
  show();
  fireEvent.pointerEnter(screen.getByRole('button', { name: m.create }));
  expect(mocks.preload).toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: m.create }));
  expect(mocks.create).toHaveBeenCalledOnce();
  const lobby = screen.getByRole('dialog', { name: "Minh Anh's meeting" });
  expect(lobby).toBeTruthy();
  expect(screen.getByText('Minh Anh', { selector: 'span' })).toBeTruthy();
  expect(screen.getByRole('button', { name: call.join_now })).toHaveProperty(
    'disabled',
    false
  );
  // No interstitial: the preparation screen never renders on this path.
  expect(screen.queryByText(call.join_step_setup)).toBeNull();
  expect(screen.queryByText(call.preparing_call)).toBeNull();
  expect(screen.queryByText(call.presence_only)).toBeNull();
  // A modal dialog: focus moves inside and stays there.
  expect(lobby.contains(document.activeElement)).toBe(true);
});

it('closes on Escape like Back and returns focus to New meeting', async () => {
  show();
  const create = screen.getByRole('button', { name: m.create });
  // A click does not focus the button in every browser (Safari); focus still
  // returns to it, not to wherever it last was.
  (document.activeElement as HTMLElement | null)?.blur();
  fireEvent.click(create);
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(create));
  await act(async () => {
    mocks.settle().resolve({ meeting: { id: MEETING } });
  });
  expect(mocks.push).not.toHaveBeenCalled();
});

it('holds an early Join and opens the room when the meeting is created', async () => {
  const { onCreated } = show();
  fireEvent.click(screen.getByRole('button', { name: m.create }));
  fireEvent.click(screen.getByRole('button', { name: call.join_now }));
  const pending = screen.getByRole('button', {
    name: new RegExp(call.join_now),
  });
  expect(pending).toHaveProperty('disabled', true);
  await act(async () => {
    mocks.settle().resolve({ meeting: { id: MEETING } });
  });
  const code = encodeRoomCode(MEETING);
  expect(mocks.push).toHaveBeenCalledWith(`/r/${code}?native=0`);
  expect(onCreated).toHaveBeenCalledOnce();
  expect(optimisticMeetings.forMeeting(MEETING)).toMatchObject({
    joinRequested: true,
    status: { kind: 'created', code },
  });
});

it('shows an inline error with retry when creation fails', async () => {
  show();
  fireEvent.click(screen.getByRole('button', { name: m.create }));
  await act(async () => {
    mocks.settle().reject(new Error('offline'));
  });
  expect(screen.getByText(m.create_failed)).toBeTruthy();
  expect(mocks.push).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: call.join_retry }));
  expect(mocks.create).toHaveBeenCalledTimes(2);
  expect(screen.queryByText(m.create_failed)).toBeNull();
});

it('offers sign-in instead of a retry when the session has expired', async () => {
  const { InternalApiError } = await import('@tuturuuu/internal-api');
  show();
  fireEvent.click(screen.getByRole('button', { name: m.create }));
  await act(async () => {
    mocks
      .settle()
      .reject(
        new (InternalApiError as never as new (status: number) => Error)(401)
      );
  });
  expect(
    screen.getByText(messages.meet.collaboration.unavailable_sign_in)
  ).toBeTruthy();
  fireEvent.click(
    screen.getByRole('button', { name: call.startup_sign_in_action })
  );
  expect(mocks.create).toHaveBeenCalledTimes(1);
  expect(mocks.push).toHaveBeenCalledWith('/login?next=%2Fws%2Fmeetings');
});

it('returns to the Meetings page on Back and ignores the late reply', async () => {
  show();
  fireEvent.click(screen.getByRole('button', { name: m.create }));
  fireEvent.click(screen.getByRole('button', { name: call.prejoin.back }));
  expect(screen.queryByRole('dialog')).toBeNull();
  await act(async () => {
    mocks.settle().resolve({ meeting: { id: MEETING } });
  });
  expect(mocks.push).not.toHaveBeenCalled();
});

it('drops an early Join when creation fails, so a retry waits for a new press', async () => {
  show();
  fireEvent.click(screen.getByRole('button', { name: m.create }));
  fireEvent.click(screen.getByRole('button', { name: call.join_now }));
  await act(async () => {
    mocks.settle().reject(new Error('offline'));
  });
  fireEvent.click(screen.getByRole('button', { name: call.join_retry }));
  await act(async () => {
    mocks.settle().resolve({ meeting: { id: MEETING } });
  });
  expect(mocks.push).toHaveBeenCalledOnce();
  expect(optimisticMeetings.forMeeting(MEETING)?.joinRequested).toBe(false);
});

it('ends an unfinished attempt when the page goes away', async () => {
  const view = render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <MeetingEntry
        canCreate
        instantLobby={{ displayName: 'Minh Anh' }}
        onCreated={vi.fn()}
        wsId="ws"
      />
    </NextIntlClientProvider>
  );
  fireEvent.click(screen.getByRole('button', { name: m.create }));
  view.unmount();
  expect(optimisticMeetings.read()).toBeNull();
  await act(async () => {
    mocks.settle().resolve({ meeting: { id: MEETING } });
  });
  expect(mocks.push).not.toHaveBeenCalled();
});

it('supersedes the room navigation when Back follows creation', async () => {
  show();
  fireEvent.click(screen.getByRole('button', { name: m.create }));
  await act(async () => {
    mocks.settle().resolve({ meeting: { id: MEETING } });
  });
  expect(mocks.push).toHaveBeenLastCalledWith(
    `/r/${encodeRoomCode(MEETING)}?native=0`
  );
  fireEvent.click(screen.getByRole('button', { name: call.prejoin.back }));
  expect(mocks.push).toHaveBeenLastCalledWith('/ws/meetings');
  expect(optimisticMeetings.read()).toBeNull();
});

it('returns to the Meetings page when Back follows the move to the room', async () => {
  const { navigate } = show();
  fireEvent.click(screen.getByRole('button', { name: m.create }));
  await act(async () => {
    mocks.settle().resolve({ meeting: { id: MEETING } });
  });
  const room = `/r/${encodeRoomCode(MEETING)}`;
  navigate(room);
  expect(screen.getByRole('dialog')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: call.prejoin.back }));
  expect(mocks.push).toHaveBeenLastCalledWith('/ws/meetings');
  expect(mocks.push).not.toHaveBeenLastCalledWith(room);
  expect(optimisticMeetings.read()).toBeNull();
});

it.each([
  ['to another page while creating', ['/ws/settings']],
  ['back from the room', [`/r/${encodeRoomCode(MEETING)}`, '/ws/meetings']],
])('ends the attempt on browser navigation %s', async (_case, paths) => {
  const { navigate } = show();
  fireEvent.click(screen.getByRole('button', { name: m.create }));
  if (paths.length > 1)
    await act(async () => {
      mocks.settle().resolve({ meeting: { id: MEETING } });
    });
  for (const path of paths) navigate(path);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(optimisticMeetings.read()).toBeNull();
  // A reply that lands afterwards opens nothing.
  await act(async () => {
    mocks.settle().resolve({ meeting: { id: MEETING } });
  });
  expect(mocks.push).toHaveBeenCalledTimes(paths.length > 1 ? 1 : 0);
});

function nameIt(title: string) {
  const field = screen.getByRole('textbox', { name: call.meeting_title });
  fireEvent.change(field, { target: { value: title } });
  fireEvent.blur(field);
  return field;
}

it('keeps a title typed before the meeting exists and saves it once it does', async () => {
  const { onCreated } = show();
  fireEvent.click(screen.getByRole('button', { name: m.create }));
  expect(nameIt('Planning')).toHaveProperty('value', 'Planning');
  expect(screen.getByRole('dialog', { name: 'Planning' })).toBeTruthy();
  expect(mocks.rename).not.toHaveBeenCalled();
  await act(async () => {
    mocks.settle().resolve({ meeting: { id: MEETING } });
  });
  expect(mocks.rename).toHaveBeenCalledExactlyOnceWith(MEETING, 'Planning');
  // Once for the new meeting and once for its title.
  expect(onCreated).toHaveBeenCalledTimes(2);
  expect(
    screen.getByRole('textbox', { name: call.meeting_title })
  ).toHaveProperty('value', 'Planning');
});

it('does not save a title nobody changed', async () => {
  show();
  fireEvent.click(screen.getByRole('button', { name: m.create }));
  nameIt('   ');
  await act(async () => {
    mocks.settle().resolve({ meeting: { id: MEETING } });
  });
  expect(mocks.rename).not.toHaveBeenCalled();
});

it('saves the title of a meeting left with Back before it existed', async () => {
  show();
  fireEvent.click(screen.getByRole('button', { name: m.create }));
  nameIt('Planning');
  fireEvent.click(screen.getByRole('button', { name: call.prejoin.back }));
  await act(async () => {
    mocks.settle().resolve({ meeting: { id: MEETING } });
  });
  expect(mocks.rename).toHaveBeenCalledExactlyOnceWith(MEETING, 'Planning');
  expect(mocks.push).not.toHaveBeenCalled();
});

it.each([
  ['on the stage', false],
  ['after Back', true],
])('says once that a title was not saved %s', async (_case, back) => {
  mocks.rename.mockRejectedValueOnce(new Error('offline'));
  show();
  fireEvent.click(screen.getByRole('button', { name: m.create }));
  nameIt('Planning');
  if (back)
    fireEvent.click(screen.getByRole('button', { name: call.prejoin.back }));
  await act(async () => {
    mocks.settle().resolve({ meeting: { id: MEETING } });
  });
  expect(toast.error).toHaveBeenCalledExactlyOnceWith(call.title_save_failed);
});

it('creates with the typed title when the first attempt failed', async () => {
  show();
  fireEvent.click(screen.getByRole('button', { name: m.create }));
  nameIt('Planning');
  await act(async () => {
    mocks.settle().reject(new Error('offline'));
  });
  fireEvent.click(screen.getByRole('button', { name: call.join_retry }));
  expect(mocks.create).toHaveBeenLastCalledWith(
    'ws',
    expect.objectContaining({ name: 'Planning' })
  );
  await act(async () => {
    mocks.settle().resolve({ meeting: { id: MEETING } });
  });
  expect(mocks.rename).not.toHaveBeenCalled();
});

it('drops typed title text on Escape before it closes the stage', async () => {
  show();
  fireEvent.click(screen.getByRole('button', { name: m.create }));
  const field = screen.getByRole('textbox', { name: call.meeting_title });
  fireEvent.change(field, { target: { value: 'Plan' } });
  fireEvent.keyDown(field, { key: 'Escape' });
  expect(screen.getByRole('dialog')).toBeTruthy();
  expect(field).toHaveProperty('value', "Minh Anh's meeting");
  fireEvent.keyDown(field, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

it('leaves the focus alone when the room takes over a title being typed', async () => {
  show();
  const create = screen.getByRole('button', { name: m.create });
  fireEvent.click(create);
  const field = screen.getByRole('textbox', { name: call.meeting_title });
  act(() => field.focus());
  fireEvent.change(field, { target: { value: 'Plan' } });
  const control = optimisticMeetings.read()?.title;
  // The room's stage adopts the entry and ends it.
  act(() => optimisticMeetings.clear());
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).not.toBe(create);
  expect(control?.read().edit?.text).toBe('Plan');
});
