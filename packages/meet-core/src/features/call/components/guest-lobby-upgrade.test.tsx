// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import {
  GuestLobbyUpgrade,
  MAX_LOBBY_UPGRADE_ATTEMPTS,
} from './guest-lobby-upgrade';
import { GuestVerificationProvider } from './guest-verification-context';

const mocks = vi.hoisted(() => ({
  join: vi.fn(),
  widget: null as null | {
    onToken: (token: string) => void;
    onHumanPass: (token: string) => void;
  },
}));
vi.mock('@tuturuuu/internal-api/meet-call', () => ({
  joinMeetCallAsGuest: mocks.join,
}));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('./guest-turnstile', () => ({
  GuestTurnstile: (props: typeof mocks.widget) => {
    mocks.widget = props;
    return <div data-testid="widget" />;
  },
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const meetingId = '7f2a528e-3bff-40ee-bfda-5b944ad03ed8';

function setup(verified = false) {
  const room = { renewSession: vi.fn() };
  render(
    <GuestVerificationProvider
      value={{ meetingId, siteKey: 'site-key', verified }}
    >
      <GuestLobbyUpgrade room={room} displayName="Lan" />
    </GuestVerificationProvider>
  );
  return room;
}

it('upgrades the waiting guest with a Turnstile token and reconnects', async () => {
  mocks.join.mockResolvedValue({ ok: true, verified: true });
  const room = setup();
  act(() => mocks.widget?.onToken('token-1'));
  await waitFor(() => expect(room.renewSession).toHaveBeenCalledOnce());
  expect(mocks.join).toHaveBeenCalledWith(meetingId, {
    displayName: 'Lan',
    turnstileToken: 'token-1',
  });
  expect(screen.getByText('lobby_upgrade_done')).toBeTruthy();
});

it('upgrades with a puzzle pass', async () => {
  mocks.join.mockResolvedValue({ ok: true, verified: true });
  const room = setup();
  act(() => mocks.widget?.onHumanPass('pass-1'));
  await waitFor(() => expect(room.renewSession).toHaveBeenCalledOnce());
  expect(mocks.join).toHaveBeenCalledWith(meetingId, {
    displayName: 'Lan',
    humanPassToken: 'pass-1',
  });
});

it('keeps the guest waiting and offers a fresh check when the upgrade fails', async () => {
  mocks.join.mockRejectedValue(new Error('403'));
  const room = setup();
  act(() => mocks.widget?.onToken('token-1'));
  await waitFor(() => expect(screen.getByText('error_turnstile')).toBeTruthy());
  expect(room.renewSession).not.toHaveBeenCalled();
  expect(screen.getByTestId('widget')).toBeTruthy();
});

it('keeps the guest unverified when the server answers with a lobby session', async () => {
  mocks.join.mockResolvedValue({ ok: true, verified: false });
  const room = setup();
  const first = mocks.widget;
  act(() => mocks.widget?.onToken('token-1'));
  await waitFor(() => expect(screen.getByText('error_turnstile')).toBeTruthy());
  expect(screen.queryByText('lobby_upgrade_done')).toBeNull();
  expect(room.renewSession).not.toHaveBeenCalled();
  // A fresh check is offered for the next attempt.
  expect(mocks.widget).not.toBe(first);
  expect(screen.getByTestId('widget')).toBeTruthy();
});

it('renews an accepted event proof without claiming Verified', async () => {
  mocks.join.mockResolvedValue({
    ok: true,
    verified: false,
    proofAccepted: true,
  });
  const room = setup();
  act(() => mocks.widget?.onToken('token-1'));
  await waitFor(() => expect(room.renewSession).toHaveBeenCalledOnce());
  expect(screen.getByText('lobby_upgrade_proof')).toBeTruthy();
  expect(screen.queryByText('lobby_upgrade_done')).toBeNull();
  expect(screen.queryByText('error_turnstile')).toBeNull();
  expect(screen.queryByTestId('widget')).toBeNull();
});

it('stops offering a fresh check after the bounded attempts', async () => {
  mocks.join.mockResolvedValue({ ok: true, verified: false });
  const room = setup();
  for (let attempt = 1; attempt <= MAX_LOBBY_UPGRADE_ATTEMPTS; attempt++) {
    act(() => mocks.widget?.onToken(`token-${attempt}`));
    await waitFor(() => expect(mocks.join).toHaveBeenCalledTimes(attempt));
  }
  await waitFor(() => expect(screen.queryByTestId('widget')).toBeNull());
  expect(screen.getByText('error_turnstile')).toBeTruthy();
  expect(screen.getByTestId('guest-lobby-upgrade')).toBeTruthy();
  expect(room.renewSession).not.toHaveBeenCalled();
});

it('renders nothing for a verified or signed-in participant', () => {
  setup(true);
  expect(screen.queryByTestId('guest-lobby-upgrade')).toBeNull();
  cleanup();
  render(
    <GuestLobbyUpgrade room={{ renewSession: vi.fn() }} displayName="Lan" />
  );
  expect(screen.queryByTestId('guest-lobby-upgrade')).toBeNull();
});
