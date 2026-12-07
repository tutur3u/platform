// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import {
  type ComponentProps,
  createContext,
  type ReactNode,
  useContext,
} from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ list: vi.fn() }));
const manage = vi.hoisted(() => ({ target: vi.fn() }));

vi.mock('next-intl', async () => {
  const messages = (await import('../../../../../messages/en.json'))
    .default as Record<string, unknown>;
  const lookup = (path: string) =>
    path
      .split('.')
      .reduce<unknown>(
        (node, key) => (node as Record<string, unknown> | undefined)?.[key],
        messages
      );
  return {
    useLocale: () => 'en',
    useTranslations:
      (namespace: string) => (key: string, values?: { name?: string }) =>
        String(lookup(`${namespace}.${key}`) ?? `${namespace}.${key}`).replace(
          '{name}',
          values?.name ?? ''
        ),
  };
});
vi.mock('@tuturuuu/internal-api', () => ({ getMemberMeetings: api.list }));
vi.mock('@tuturuuu/icons', () => {
  const Icon = () => null;
  return {
    Calendar: Icon,
    ChevronRight: Icon,
    Ellipsis: Icon,
    ExternalLink: Icon,
    Info: Icon,
    Loader2: Icon,
    Pencil: Icon,
    Trash2: Icon,
  };
});
vi.mock('@tuturuuu/icons/lucide-static', () => ({ CalendarClock: () => null }));
vi.mock('@tuturuuu/ui/button', () => ({
  Button: ({
    children,
    asChild: _asChild,
    ...props
  }: ComponentProps<'button'> & { asChild?: boolean }) => (
    <button type="button" {...props}>
      {children}
    </button>
  ),
}));
vi.mock('@tuturuuu/ui/dropdown-menu', () => {
  const Part = ({ children }: { children?: ReactNode }) => <>{children}</>;
  return {
    DropdownMenu: Part,
    DropdownMenuContent: Part,
    DropdownMenuItem: ({
      asChild,
      children,
      onSelect,
    }: {
      asChild?: boolean;
      children: ReactNode;
      onSelect?: () => void;
    }) =>
      asChild ? (
        <>{children}</>
      ) : (
        <button onClick={onSelect} type="button">
          {children}
        </button>
      ),
    DropdownMenuSeparator: () => null,
    DropdownMenuTrigger: () => null,
  };
});
vi.mock('@tuturuuu/ui/toggle-group', () => {
  const Group = createContext<(value: string) => void>(() => {});
  return {
    ToggleGroup: ({
      children,
      onValueChange,
    }: {
      children: ReactNode;
      onValueChange: (value: string) => void;
    }) => (
      <Group.Provider value={onValueChange}>
        <div role="group">{children}</div>
      </Group.Provider>
    ),
    ToggleGroupItem: ({
      children,
      value,
    }: {
      children: ReactNode;
      value: string;
    }) => {
      const onValueChange = useContext(Group);
      return (
        <button onClick={() => onValueChange(value)} type="button">
          {children}
        </button>
      );
    },
  };
});
vi.mock('@tuturuuu/ui/select', () => ({
  Select: ({
    children,
    onValueChange,
    value,
  }: {
    children: ReactNode;
    onValueChange: (value: string) => void;
    value: string;
  }) => (
    <select
      aria-label="Filter by workspace"
      onChange={(event) => onValueChange(event.target.value)}
      value={value}
    >
      {children}
    </select>
  ),
  SelectContent: ({ children }: { children: ReactNode }) => <>{children}</>,
  SelectItem: ({ children, value }: { children: ReactNode; value: string }) => (
    <option value={value}>{children}</option>
  ),
  SelectTrigger: () => null,
  SelectValue: () => null,
}));
vi.mock('next/link', () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('@/constants/common', () => ({
  CALENDAR_URL: 'https://calendar.example.test',
}));
vi.mock('@/features/call/components/meeting-local-time', () => ({
  useMeetingTimeZone: () => 'UTC',
}));
vi.mock('@/features/call/components/meeting-room-action', () => ({
  MeetingRoomAction: () => null,
}));
vi.mock('@/features/call/components/meeting-entry', () => ({
  MeetingEntry: () => null,
}));
vi.mock('./components/meeting-manage-dialogs', () => ({
  MeetingManageDialogs: ({ target }: { target: unknown }) => {
    manage.target(target);
    return null;
  },
}));

import { PersonalMeetingsContent } from './personal-meetings-content';

const workspaces = {
  acme: { avatar_url: null, id: 'ws-acme', name: 'Acme', personal: false },
  beta: { avatar_url: null, id: 'ws-beta', name: 'Beta', personal: false },
  personal: {
    avatar_url: null,
    id: 'ws-personal',
    name: 'Alex',
    personal: true,
  },
};

function row(
  id: string,
  workspace: (typeof workspaces)[keyof typeof workspaces],
  time: string,
  calendarEventId?: string
) {
  return {
    calendar_event: calendarEventId
      ? {
          end_at: new Date(Date.parse(time) + 3_600_000).toISOString(),
          id: calendarEventId,
          start_at: time,
        }
      : null,
    created_at: '2029-12-01T00:00:00.000Z',
    creator_id: 'actor',
    id,
    name: `Meeting ${id}`,
    time,
    workspace,
    ws_id: workspace.id,
  };
}

const page = (filter: 'upcoming' | 'past', meetings: unknown[]) => ({
  filter,
  meetings,
  page: 1,
  pageSize: 50,
  totalCount: meetings.length,
});

function renderHome() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <PersonalMeetingsContent accountId="actor" canCreate wsId="ws-personal" />
    </QueryClientProvider>
  );
  return client;
}

const headings = () =>
  screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);

beforeEach(() => {
  api.list.mockImplementation(async ({ filter }: { filter: string }) =>
    filter === 'upcoming'
      ? page('upcoming', [
          row('acme-1', workspaces.acme, '2030-01-08T09:00:00.000Z', 'ev-acme'),
          row('beta-1', workspaces.beta, '2030-01-09T09:00:00.000Z'),
          row('personal-1', workspaces.personal, '2030-01-10T09:00:00.000Z'),
          row(
            'acme-2',
            workspaces.acme,
            '2030-01-12T09:00:00.000Z',
            'ev-acme-2'
          ),
        ])
      : page('past', [
          row('beta-old', workspaces.beta, '2029-11-01T09:00:00.000Z'),
        ])
  );
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('personal workspace meetings across workspaces', () => {
  it('groups upcoming meetings with Personal first and the rest by next start', async () => {
    renderHome();
    await screen.findByText('Meeting acme-1');
    expect(api.list).toHaveBeenCalledWith(
      expect.objectContaining({ filter: 'upcoming' })
    );
    expect(headings().map((text) => text?.replace(/\d+$/, ''))).toEqual([
      'Personal',
      'Acme',
      'Beta',
    ]);
    const acme = screen.getByText('Meeting acme-1').closest('section');
    expect(
      within(acme as HTMLElement).getByText('Meeting acme-2')
    ).toBeTruthy();
  });

  it('links to Calendar in the owning workspace only where an event exists', async () => {
    renderHome();
    await screen.findByText('Meeting acme-1');
    const links = screen
      .getAllByRole('link', { name: /In Calendar/ })
      .map((link) => link.getAttribute('href') ?? '');
    expect(links).toHaveLength(2);
    for (const href of links) expect(href).toContain('/ws-acme');
    expect(
      within(
        screen.getByText('Meeting beta-1').closest('li') as HTMLElement
      ).queryByRole('link', { name: /In Calendar/ })
    ).toBeNull();
  });

  it('shows the past meetings grouped by workspace and hides workspaces without any', async () => {
    renderHome();
    await screen.findByText('Meeting acme-1');
    fireEvent.click(screen.getByRole('button', { name: 'Past' }));
    await screen.findByText('Meeting beta-old');
    expect(api.list).toHaveBeenCalledWith(
      expect.objectContaining({ filter: 'past' })
    );
    expect(headings().map((text) => text?.replace(/\d+$/, ''))).toEqual([
      'Beta',
    ]);
  });

  it('narrows to one workspace from the mobile filter', async () => {
    renderHome();
    await screen.findByText('Meeting acme-1');
    fireEvent.change(screen.getByLabelText('Filter by workspace'), {
      target: { value: 'ws-beta' },
    });
    expect(headings().map((text) => text?.replace(/\d+$/, ''))).toEqual([
      'Beta',
    ]);
  });

  it('keeps the workspace select available at every width', async () => {
    renderHome();
    await screen.findByText('Meeting acme-1');
    const wrapper = screen.getByLabelText('Filter by workspace').parentElement;
    expect(wrapper?.className).not.toContain('hidden');
  });

  it('returns to every workspace when the selected one has no meetings left', async () => {
    const client = renderHome();
    await screen.findByText('Meeting acme-1');
    fireEvent.change(screen.getByLabelText('Filter by workspace'), {
      target: { value: 'ws-acme' },
    });
    expect(headings().map((text) => text?.replace(/\d+$/, ''))).toEqual([
      'Acme',
    ]);
    api.list.mockResolvedValue(
      page('upcoming', [
        row('personal-1', workspaces.personal, '2030-01-10T09:00:00.000Z'),
      ])
    );
    await client.invalidateQueries();
    await waitFor(() =>
      expect(screen.queryByText('Meeting acme-1')).toBeNull()
    );
    expect(screen.queryByText('Nothing scheduled')).toBeNull();
    expect(screen.getByText('Meeting personal-1')).toBeTruthy();
  });

  it('targets edit and delete at the workspace that owns the row', async () => {
    renderHome();
    await screen.findByText('Meeting acme-1');
    const acmeRow = screen.getByText('Meeting acme-1').closest('li');
    fireEvent.click(
      within(acmeRow as HTMLElement).getByRole('button', { name: 'Delete' })
    );
    await waitFor(() =>
      expect(manage.target).toHaveBeenLastCalledWith({
        kind: 'delete',
        meeting: expect.objectContaining({ id: 'acme-1', wsId: 'ws-acme' }),
      })
    );
    fireEvent.click(
      within(acmeRow as HTMLElement).getByRole('button', { name: 'Edit' })
    );
    await waitFor(() =>
      expect(manage.target).toHaveBeenLastCalledWith({
        kind: 'edit',
        meeting: expect.objectContaining({ id: 'acme-1', wsId: 'ws-acme' }),
      })
    );
  });

  it('says so when there is nothing scheduled in any workspace', async () => {
    api.list.mockResolvedValue(page('upcoming', []));
    renderHome();
    expect(await screen.findByText('Nothing scheduled')).toBeTruthy();
    expect(screen.queryAllByRole('heading', { level: 2 })).toHaveLength(0);
  });
});
