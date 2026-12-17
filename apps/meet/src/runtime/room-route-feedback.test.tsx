// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import en from '../../messages/en.json';
import vietnamese from '../../messages/vi.json';
import { roomFeedbackMessages } from './room-feedback-messages';
import { isRoomPath, RoomRouteFeedback } from './room-route-feedback';

const route = vi.hoisted(() => ({
  pathname: '/vi/r/code',
  base: '',
  invalidate: vi.fn(async () => {}),
  navigate: vi.fn(async () => {}),
}));
vi.mock('@tanstack/react-router', async (original) => ({
  ...(await original<typeof import('@tanstack/react-router')>()),
  useLocation: () => route.pathname,
  useNavigate: () => route.navigate,
  useRouter: () => ({
    invalidate: route.invalidate,
    navigate: route.navigate,
  }),
}));
// The Meet build resolves next/navigation to its TanStack bridge, so shared
// prejoin components rendered by the route shell use the same router here.
vi.mock('next/navigation', () => import('./next-navigation'));
vi.mock('@tuturuuu/start-bridge/app-url', async (original) => ({
  ...(await original<typeof import('@tuturuuu/start-bridge/app-url')>()),
  withAppBase: (path: string) => `${route.base}${path}`,
}));
vi.mock('./app-providers', () => ({
  AppProviders: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock('@tuturuuu/ui/custom/app-error-boundary', () => ({
  AppErrorBoundary: () => <span>generic error</span>,
}));

import { ErrorPage, NotFoundPage, Pending } from './router-shell';
import { optimisticMeetings } from '@tuturuuu/meet-core/features/call/prejoin/optimistic-meeting';

afterEach(() => {
  cleanup();
  optimisticMeetings.clear();
  route.base = '';
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});
it.each(['/r/code', '/vi/r/code', '/en/r/code/'])(
  'recognizes room path %s',
  (path) => expect(isRoomPath(path)).toBe(true)
);
it.each(['/', '/personal/meetings', '/r/code/preview'])(
  'keeps unrelated route %s unchanged',
  (path) => expect(isRoomPath(path)).toBe(false)
);
it.each(['en', 'vi'] as const)(
  'renders missing room and error recovery in %s',
  (locale) => {
    const pathname = locale === 'vi' ? '/vi/r/code' : '/r/code';
    const copy = (locale === 'vi' ? vietnamese : en).meet.call;
    const retry = vi.fn();
    const view = render(
      <RoomRouteFeedback pathname={pathname} state="missing" />
    );
    expect(
      screen.getByRole('heading', { name: copy.join_missing_title })
    ).toBeTruthy();
    expect(screen.getByText(copy.join_missing_hint)).toBeTruthy();
    expect(screen.queryByText(copy.resource_limits_hint)).toBeNull();
    view.rerender(
      <RoomRouteFeedback pathname={pathname} state="error" onRetry={retry} />
    );
    fireEvent.click(
      screen.getByRole('button', { name: copy.connection_refresh })
    );
    expect(retry).toHaveBeenCalledOnce();
    expect(screen.getByText(copy.join_error_hint)).toBeTruthy();
  }
);

it.each(['en', 'vi'] as const)(
  'uses native room entrypoints for bounded recovery in %s',
  async (locale) => {
    route.pathname = locale === 'vi' ? '/vi/r/code' : '/r/code';
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const copy = (locale === 'vi' ? vietnamese : en).meet.call;
    const view = render(<Pending />);
    expect(
      screen.getByRole('heading', { name: copy.join_step_setup })
    ).toBeTruthy();
    expect(screen.queryByText(copy.resource_limits_hint)).toBeNull();
    act(() => vi.advanceTimersByTime(30_000));
    expect(
      screen.getByRole('heading', { name: copy.join_loading_slow_title })
    ).toBeTruthy();
    expect(screen.getByRole('link', { name: copy.back_to_meet })).toBeTruthy();
    view.rerender(<NotFoundPage />);
    expect(
      screen.getByRole('heading', { name: copy.join_missing_title })
    ).toBeTruthy();
    const reset = vi.fn();
    view.rerender(<ErrorPage error={new Error('fixture')} reset={reset} />);
    fireEvent.click(
      screen.getByRole('button', { name: copy.connection_refresh })
    );
    expect(route.invalidate).toHaveBeenCalledOnce();
    await act(async () => {});
    expect(reset).toHaveBeenCalledOnce();
  }
);

it.each([
  ['en', en],
  ['vi', vietnamese],
] as const)(
  'keeps the room feedback subset aligned with %s messages',
  (locale, full) => {
    expect(full.meet.call).toMatchObject(
      roomFeedbackMessages[locale].meet.call
    );
  }
);

it('keeps a just-created meeting on its pre-join stage while the room loads', () => {
  route.pathname = '/r/code';
  const copy = en.meet.call;
  const attempt = optimisticMeetings.begin({
    title: "Minh Anh's meeting",
    displayName: 'Minh Anh',
    leaveHref: '/ws/meetings',
    intl: { locale: 'en', messages: en },
  });
  optimisticMeetings.update(attempt, {
    status: { kind: 'created', meetingId: 'meeting', code: 'code' },
  });
  const view = render(<Pending />);
  expect(
    screen.getByRole('textbox', { name: copy.meeting_title })
  ).toHaveProperty('value', "Minh Anh's meeting");
  expect(screen.getByRole('button', { name: copy.join_now })).toHaveProperty(
    'disabled',
    false
  );
  expect(screen.queryByText(copy.join_step_setup)).toBeNull();
  expect(screen.queryByText(copy.presence_only)).toBeNull();
  // Any other room keeps the preparation screen.
  route.pathname = '/r/other';
  view.rerender(<Pending />);
  expect(
    screen.getByRole('heading', { name: copy.join_step_setup })
  ).toBeTruthy();
});

function createdMeeting() {
  const attempt = optimisticMeetings.begin({
    title: "Minh Anh's meeting",
    displayName: 'Minh Anh',
    leaveHref: '/ws/meetings',
    intl: { locale: 'en', messages: en },
  });
  optimisticMeetings.update(attempt, {
    joinRequested: true,
    status: { kind: 'created', meetingId: 'meeting', code: 'code' },
  });
}

it('returns to the Meetings page under the app mount on Back', () => {
  route.pathname = '/r/code';
  route.base = '/meet';
  createdMeeting();
  render(<Pending />);
  fireEvent.click(
    screen.getByRole('button', { name: en.meet.call.prejoin.back })
  );
  expect(route.navigate).toHaveBeenCalledWith({ href: '/meet/ws/meetings' });
  expect(optimisticMeetings.read()).toBeNull();
});

it('keeps the stage with Retry inline when the room fails to load', () => {
  const copy = en.meet.call;
  createdMeeting();
  const retry = vi.fn();
  render(
    <RoomRouteFeedback pathname="/r/code" state="error" onRetry={retry} />
  );
  expect(
    screen.getByRole('textbox', { name: copy.meeting_title })
  ).toHaveProperty('value', "Minh Anh's meeting");
  expect(screen.getByText(copy.startup_unavailable)).toBeTruthy();
  expect(screen.queryByText(copy.join_error_hint)).toBeNull();
  // The early Join does not fire after the retry; it takes a new press.
  expect(optimisticMeetings.read()?.joinRequested).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: copy.join_retry }));
  expect(retry).toHaveBeenCalledOnce();
});

it.each([
  ['a missing room', 'missing', undefined],
  ['a failure with no retry', 'error', undefined],
] as const)('ends a just-created meeting for %s', (_case, state, onRetry) => {
  createdMeeting();
  render(
    <RoomRouteFeedback pathname="/r/code" state={state} onRetry={onRetry} />
  );
  expect(optimisticMeetings.read()).toBeNull();
});

it.each([
  [
    'ends the attempt when browser navigation leaves the room',
    '/ws/meetings',
    true,
  ],
  ['keeps it when the room itself takes over', '/r/code', false],
] as const)('%s', (_case, location, ends) => {
  route.pathname = '/r/code';
  createdMeeting();
  window.history.pushState(null, '', '/r/code');
  const view = render(<Pending />);
  window.history.pushState(null, '', location);
  view.unmount();
  // A later visit to the room cannot pick up the early Join.
  expect(optimisticMeetings.read() === null).toBe(ends);
  window.history.pushState(null, '', '/');
});
