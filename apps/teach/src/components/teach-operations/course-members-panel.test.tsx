import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import en from '../../../messages/en.json';
import { courseContactsLinks } from './course-contacts-links';
import { CourseMembersPanel } from './course-members-panel';

const api = vi.hoisted(() => ({
  addWorkspaceCourseMembers: vi.fn(),
  getClassTuition: vi.fn(),
  listWorkspaceCourseMembers: vi.fn(),
  listWorkspaceUsers: vi.fn(),
  removeWorkspaceCourseMember: vi.fn(),
}));

const toastError = vi.hoisted(() => vi.fn());

vi.mock('@tuturuuu/ui/sonner', () => ({ toast: { error: toastError } }));

const rollout = vi.hoisted(() => ({ enabled: vi.fn() }));

vi.mock('@tuturuuu/education-core/education/lms-rollout', () => ({
  learnerProgressRoutesEnabled: rollout.enabled,
}));

vi.mock('@tuturuuu/internal-api/finance-class-tuition', () => ({
  getClassTuition: api.getClassTuition,
}));

vi.mock('@tuturuuu/internal-api', () => api);

beforeEach(() => {
  rollout.enabled.mockReturnValue(false);
  api.listWorkspaceUsers.mockResolvedValue({ data: [] });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});

function renderRoster() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider
        locale="en"
        messages={en}
        now={new Date('2026-11-20T01:00:00Z')}
        timeZone="UTC"
      >
        <CourseMembersPanel courseId="class-7" wsId="center" />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  return client;
}

it('links the existing class and roster profiles and displays recorded roles', async () => {
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', '');
  api.listWorkspaceCourseMembers.mockResolvedValue({
    data: [{ id: 'person', full_name: 'Alex Morgan', role: 'TEACHER' }],
  });
  renderRoster();

  const group = await screen.findByRole('link', {
    name: 'Open class in Contacts',
  });
  expect(group.getAttribute('href')).toBe(
    'https://contacts.tuturuuu.com/center/users/groups/class-7'
  );
  expect(
    screen.getByRole('link', { name: 'Alex Morgan' }).getAttribute('href')
  ).toBe('https://contacts.tuturuuu.com/center/users/database/person');
  expect(screen.getByText('Teacher')).toBeTruthy();
});

it('does not show a roster handoff when its access check fails', async () => {
  api.listWorkspaceCourseMembers.mockRejectedValue(new Error('Forbidden'));
  const client = renderRoster();

  await waitFor(() =>
    expect(
      client.getQueryState(['teach-course-members', 'center', 'class-7'])
        ?.status
    ).toBe('error')
  );
  expect(
    await screen.findByText('Could not load the class roster.')
  ).toBeTruthy();
  expect(
    screen.queryByRole('link', { name: 'Open class in Contacts' })
  ).toBeNull();
});

it('uses the active Contacts mount and preserves each identifier as one segment', () => {
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', 'contacts');
  const links = courseContactsLinks('ws/name', 'class#id');
  expect(links?.group).toBe(
    'https://tuturuuu.com/contacts/ws%2Fname/users/groups/class%23id'
  );
  expect(links?.profile('user?query')).toBe(
    'https://tuturuuu.com/contacts/ws%2Fname/users/database/user%3Fquery'
  );
});

it('reads Finance on request and binds statuses to the roster contact ID', async () => {
  rollout.enabled.mockReturnValue(true);
  api.listWorkspaceCourseMembers.mockResolvedValue({
    data: [
      { id: 'student-a', full_name: 'Alex Morgan', role: 'STUDENT' },
      { id: 'student-b', full_name: 'Minh An', role: 'STUDENT' },
    ],
  });
  api.getClassTuition.mockResolvedValue({
    data: [
      { contact_id: 'student-b', status: 'pending' },
      { contact_id: 'student-a', status: 'paid' },
    ],
    next_cursor: null,
  });
  renderRoster();

  const button = await screen.findByRole('button', { name: 'Tuition status' });
  expect(api.getClassTuition).not.toHaveBeenCalled();
  fireEvent.click(button);
  await screen.findByText('Paid');
  expect(api.getClassTuition).toHaveBeenCalledExactlyOnceWith(
    'center',
    'class-7',
    { month: '2026-11', view: 'staff', after: undefined }
  );
  expect(screen.getByText('Paid').closest('div')?.textContent).toContain(
    'Alex Morgan'
  );
  expect(screen.getByText('Pending').closest('div')?.textContent).toContain(
    'Minh An'
  );
});

it.each([
  {
    action: 'add',
    args: ['center', 'class-7', { memberIds: ['guest'] }],
    button: /Minh An/,
    request: api.addWorkspaceCourseMembers,
  },
  {
    action: 'remove',
    args: ['center', 'class-7', 'member'],
    button: en.teachMembers.remove,
    request: api.removeWorkspaceCourseMember,
  },
])(
  'shows one message when it cannot $action a member and allows another try',
  async ({ args, button, request }) => {
    api.listWorkspaceCourseMembers.mockResolvedValue({
      data: [{ id: 'member', full_name: 'Alex Morgan', role: 'STUDENT' }],
    });
    api.listWorkspaceUsers.mockResolvedValue({
      data: [{ id: 'guest', full_name: 'Minh An' }],
    });
    request
      .mockRejectedValueOnce(new Error('server detail'))
      .mockResolvedValueOnce({});
    renderRoster();
    const control = await screen.findByRole<HTMLButtonElement>('button', {
      name: button,
    });
    expect(await screen.findByText('Alex Morgan')).toBeTruthy();

    fireEvent.click(control);

    await waitFor(() =>
      expect(toastError.mock.calls).toEqual([
        [
          en['settings-account']['error-occurred'],
          { description: en['settings-account']['please-try-again'] },
        ],
      ])
    );
    await waitFor(() => expect(control.disabled).toBe(false));
    expect(api.listWorkspaceCourseMembers).toHaveBeenCalledTimes(1);

    fireEvent.click(control);

    await waitFor(() =>
      expect(api.listWorkspaceCourseMembers).toHaveBeenCalledTimes(2)
    );
    expect(request.mock.calls).toEqual([args, args]);
    expect(toastError).toHaveBeenCalledTimes(1);
  }
);

it('tells people without a visible email apart in the picker', async () => {
  api.listWorkspaceCourseMembers.mockResolvedValue({ data: [] });
  api.listWorkspaceUsers.mockResolvedValue({
    data: [
      { id: '11111111-a', full_name: 'Minh An', display_name: 'Bean' },
      { id: '22222222-a', full_name: 'Minh An', display_name: null },
      { id: '33333333-a', full_name: 'Minh An', display_name: null },
      { id: '44444444-a', full_name: null, display_name: null },
    ],
  });
  renderRoster();

  await screen.findByText('Bean');
  expect(
    screen
      .getAllByRole('button')
      .map((button) => button.textContent)
      .filter(Boolean)
  ).toEqual([
    'Minh AnBean',
    'Minh An#22222222',
    'Minh An#33333333',
    '44444444-a',
  ]);
});

it('shows the email line as it is when the answer has one', async () => {
  api.listWorkspaceCourseMembers.mockResolvedValue({ data: [] });
  api.listWorkspaceUsers.mockResolvedValue({
    data: [
      {
        id: 'person-a',
        full_name: 'Minh An',
        display_name: 'Bean',
        email: 'an@example.invalid',
      },
      {
        id: 'person-b',
        full_name: 'Alex Morgan',
        display_name: 'Lex',
        email: null,
      },
    ],
  });
  renderRoster();

  expect(await screen.findByText('an@example.invalid')).toBeTruthy();
  expect(screen.getByText('Alex Morgan')).toBeTruthy();
  expect(screen.queryByText('Bean')).toBeNull();
  expect(screen.queryByText('Lex')).toBeNull();
});
