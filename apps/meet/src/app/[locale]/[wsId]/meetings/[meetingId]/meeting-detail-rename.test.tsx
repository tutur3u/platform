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
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../messages/en.json';
import { meetingsQueryPrefix } from '../components/use-meeting-pages';
import { MeetingDetailRename } from './meeting-detail-rename';

const mocks = vi.hoisted(() => ({
  access: vi.fn(),
  role: vi.fn(),
  refresh: vi.fn(),
  update: vi.fn(),
  error: vi.fn(),
}));

vi.mock('@tuturuuu/meet-core/features/call/lib/call-access', () => ({
  getMeetCallAccess: mocks.access,
}));
vi.mock('@tuturuuu/meet-core/features/call/server/class-role', () => ({
  resolveMeetClassRole: mocks.role,
}));
vi.mock('@tuturuuu/internal-api', () => ({
  getWorkspaceMeetings: vi.fn(),
  updateMeetCallTitle: mocks.update,
}));
vi.mock('@tuturuuu/ui/sonner', () => ({ toast: { error: mocks.error } }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}));

const accountId = 'account';
const wsId = 'workspace';
const meetingId = 'meeting';
const name = 'Weekly sync';

function allowRole(isHost: boolean, coHost: boolean) {
  mocks.access.mockResolvedValue({ isHost, meeting: { ws_id: wsId } });
  mocks.role.mockResolvedValue({ coHost });
}

async function show() {
  const queryClient = new QueryClient();
  const action = async (title: string) => (
    <QueryClientProvider client={queryClient}>
      <NextIntlClientProvider locale="en" messages={messages}>
        {await MeetingDetailRename({ accountId, meetingId, name: title, wsId })}
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  const { rerender } = render(await action(name));
  return {
    queryClient,
    updateTitle: async (title: string) => rerender(await action(title)),
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  allowRole(true, false);
});
afterEach(cleanup);

it.each([
  { isHost: true, coHost: false },
  { isHost: false, coHost: true },
])(
  'shows the rename control for $isHost host or $coHost co-host',
  async ({ isHost, coHost }) => {
    allowRole(isHost, coHost);
    await show();
    expect(
      screen.getByRole('button', { name: 'Rename meeting' })
    ).toBeDefined();
  }
);

it('hides rename from a participant without room management rights', async () => {
  allowRole(false, false);
  await show();
  expect(screen.queryByRole('button', { name: 'Rename meeting' })).toBeNull();
  expect(mocks.update).not.toHaveBeenCalled();
});

it('hides rename when call access returns a different workspace', async () => {
  mocks.access.mockResolvedValue({
    isHost: true,
    meeting: { ws_id: 'other-workspace' },
  });
  await show();
  expect(screen.queryByRole('button', { name: 'Rename meeting' })).toBeNull();
  expect(mocks.role).not.toHaveBeenCalled();
});

it('saves the trimmed title, refreshes detail, and invalidates cached list searches', async () => {
  mocks.update.mockResolvedValue({ name: 'Renamed' });
  const { queryClient } = await show();
  const list = [...meetingsQueryPrefix(wsId, accountId), ''];
  const search = [...meetingsQueryPrefix(wsId, accountId), name];
  const otherWorkspace = [
    ...meetingsQueryPrefix('other-workspace', accountId),
    '',
  ];
  for (const key of [list, search, otherWorkspace])
    queryClient.setQueryData(key, name);

  fireEvent.click(screen.getByRole('button', { name: 'Rename meeting' }));
  const input = screen.getByRole('textbox', { name: 'Meeting title' });
  expect(input).toHaveProperty('value', name);
  expect(input).toHaveProperty('maxLength', 255);
  const save = screen.getByRole('button', { name: 'Save title' });
  fireEvent.change(input, { target: { value: '   ' } });
  expect(save).toHaveProperty('disabled', true);
  fireEvent.change(input, { target: { value: ' Renamed ' } });
  fireEvent.click(save);

  await waitFor(() => expect(mocks.refresh).toHaveBeenCalledOnce());
  expect(mocks.update).toHaveBeenCalledWith(meetingId, 'Renamed');
  expect(queryClient.getQueryState(list)?.isInvalidated).toBe(true);
  expect(queryClient.getQueryState(search)?.isInvalidated).toBe(true);
  expect(queryClient.getQueryState(otherWorkspace)?.isInvalidated).toBe(false);
});

it('keeps a newer title delivered while the rename request was in flight', async () => {
  const pending = Promise.withResolvers<{ name: string }>();
  mocks.update.mockReturnValue(pending.promise);
  const { updateTitle } = await show();
  const open = () =>
    fireEvent.click(screen.getByRole('button', { name: 'Rename meeting' }));

  open();
  fireEvent.change(screen.getByRole('textbox', { name: 'Meeting title' }), {
    target: { value: 'Submitted name' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save title' }));
  await waitFor(() => expect(mocks.update).toHaveBeenCalledOnce());
  await updateTitle('Newer name');
  await act(async () => pending.resolve({ name: 'Submitted name' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

  open();
  expect(screen.getByRole('textbox', { name: 'Meeting title' })).toHaveProperty(
    'value',
    'Newer name'
  );
});

it('keeps the draft open and leaves page data alone if the server rejects the rename', async () => {
  mocks.update.mockRejectedValue(new Error('Permission denied'));
  await show();
  fireEvent.click(screen.getByRole('button', { name: 'Rename meeting' }));
  const input = screen.getByRole('textbox', { name: 'Meeting title' });
  fireEvent.change(input, { target: { value: 'Unsaved name' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save title' }));

  await waitFor(() => expect(mocks.error).toHaveBeenCalledOnce());
  expect(input).toHaveProperty('value', 'Unsaved name');
  expect(mocks.refresh).not.toHaveBeenCalled();
});
