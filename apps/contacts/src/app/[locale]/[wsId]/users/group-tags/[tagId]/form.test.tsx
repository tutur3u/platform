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
import en from '../../../../../../../messages/en.json';
import viMessages from '../../../../../../../messages/vi.json';
import UserGroupForm from './form';

type Group = { id: string; name: string | null };

const mocks = vi.hoisted(() => ({
  change: vi.fn(),
  listGroups: vi.fn(),
  refresh: vi.fn(),
  saved: { groups: [] as { id: string; name: string | null }[] },
  toastError: vi.fn(),
}));

vi.mock('@/lib/mounted-api', () => ({
  mountedFetch: async (url: string, init: RequestInit) =>
    init.method
      ? mocks.change(url, init)
      : Response.json({
          count: mocks.saved.groups.length,
          data: mocks.saved.groups,
        }),
}));

vi.mock('@tuturuuu/internal-api/user-groups', () => ({
  listWorkspaceUserGroups: mocks.listGroups,
}));

vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { error: mocks.toastError },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}));

vi.mock('@tuturuuu/ui/custom/search-bar', () => ({ default: () => null }));

vi.mock('@tuturuuu/ui/custom/user-filters', () => ({
  Filter: ({
    onSet,
    options,
  }: {
    onSet: (ids: string[]) => Promise<void>;
    options: { label: string }[];
  }) => (
    <button onClick={() => void onSet(['group-2'])} type="button">
      add: {options.map(({ label }) => label).join(', ')}
    </button>
  ),
}));

const first: Group = { id: 'group-1', name: 'Morning class' };
const second: Group = { id: 'group-2', name: 'Evening class' };
const changePath = '/api/v1/workspaces/ws-1/group-tags/tag-1/user-groups';

function showForm(locale: 'en' | 'vi' = 'en') {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider
        locale={locale}
        messages={locale === 'en' ? en : viMessages}
        timeZone="UTC"
      >
        <UserGroupForm tagId="tag-1" wsId="ws-1" />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

const removeButton = () =>
  screen.getByRole<HTMLButtonElement>('button', { name: en.common.remove });

const failures = [
  { answer: async () => new Response('{}', { status: 403 }), kind: 'refusal' },
  {
    answer: async () => {
      throw new TypeError('offline');
    },
    kind: 'network failure',
  },
];

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  mocks.saved.groups = [first];
  mocks.listGroups.mockResolvedValue({ count: 2, data: [first, second] });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it.each(failures)(
  'shows one error when adding ends in a $kind',
  async ({ answer }) => {
    mocks.change.mockImplementation(answer);
    showForm();
    await screen.findByText('Morning class');

    fireEvent.click(screen.getByRole('button', { name: /^add/ }));

    await waitFor(() =>
      expect(mocks.toastError.mock.calls).toEqual([[en.common.error_saving]])
    );
    expect(screen.getByText('Morning class')).toBeTruthy();
    expect(screen.queryByText('Evening class')).toBeNull();
  }
);

it.each(failures)(
  'keeps the group when removing ends in a $kind',
  async ({ answer }) => {
    mocks.change.mockImplementation(answer);
    showForm();
    await screen.findByText('Morning class');

    fireEvent.click(removeButton());

    await waitFor(() =>
      expect(mocks.toastError.mock.calls).toEqual([[en.common.error_saving]])
    );
    await waitFor(() => expect(removeButton().disabled).toBe(false));
    expect(screen.getByText('Morning class')).toBeTruthy();
  }
);

it('shows a change that was saved although its answer was lost', async () => {
  mocks.change.mockImplementation(async () => {
    mocks.saved.groups = [first, second];
    throw new TypeError('offline');
  });
  showForm();
  await screen.findByText('Morning class');

  fireEvent.click(screen.getByRole('button', { name: /^add/ }));

  expect(await screen.findByText('Evening class')).toBeTruthy();
});

it('adds a group without an error', async () => {
  mocks.change.mockImplementation(async () => {
    mocks.saved.groups = [first, second];
    return Response.json({});
  });
  showForm();
  await screen.findByText('Morning class');

  fireEvent.click(screen.getByRole('button', { name: /^add/ }));

  expect(await screen.findByText('Evening class')).toBeTruthy();
  expect(mocks.change).toHaveBeenCalledExactlyOnceWith(
    changePath,
    expect.objectContaining({
      body: JSON.stringify({ groupIds: ['group-2'] }),
      method: 'POST',
    })
  );
  expect(mocks.refresh).toHaveBeenCalledTimes(1);
  expect(mocks.toastError).not.toHaveBeenCalled();
});

it('sends one request while a group is being removed', async () => {
  let finish = () => {};
  mocks.change.mockReturnValue(
    new Promise<Response>((resolve) => {
      finish = () => {
        mocks.saved.groups = [];
        resolve(Response.json({}));
      };
    })
  );
  showForm();
  await screen.findByText('Morning class');

  fireEvent.click(removeButton());
  expect(removeButton().disabled).toBe(true);
  fireEvent.click(removeButton());
  await act(async () => finish());

  expect(await screen.findByText(en['ws-user-groups'].no_groups)).toBeTruthy();
  expect(mocks.change).toHaveBeenCalledExactlyOnceWith(
    `${changePath}/group-1`,
    { method: 'DELETE' }
  );
  expect(mocks.toastError).not.toHaveBeenCalled();
});

it('shows Vietnamese texts for a missing name and an empty list', async () => {
  mocks.saved.groups = [{ id: 'group-1', name: null }];
  mocks.listGroups.mockResolvedValue({ count: 0, data: [] });
  showForm('vi');

  expect(await screen.findByText(viMessages.common.unnamed)).toBeTruthy();
  expect(
    screen.getByRole('button', { name: viMessages.common.remove })
  ).toBeTruthy();

  cleanup();
  mocks.saved.groups = [];
  mocks.listGroups.mockResolvedValue({
    count: 1,
    data: [{ id: 'group-1', name: null }],
  });
  showForm('vi');

  expect(
    await screen.findByText(viMessages['ws-user-groups'].no_groups)
  ).toBeTruthy();
  const picker = `add: ${viMessages.common.unnamed}`;
  expect(await screen.findByRole('button', { name: picker })).toBeTruthy();
});
