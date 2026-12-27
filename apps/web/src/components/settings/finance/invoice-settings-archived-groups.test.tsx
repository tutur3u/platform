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
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import InvoiceSettings from './invoice-settings';

const CREATION = 'INVOICE_BLOCKED_GROUP_IDS_FOR_CREATION';
const PENDING = 'INVOICE_BLOCKED_GROUP_IDS_FOR_PENDING';
const HIDE_MEMBERS = 'INVOICE_HIDE_BLOCKED_GROUP_MEMBERS_FOR_PENDING';
const GUESTS = 'Guests (group_archived)';
const server = vi.hoisted(() => ({
  canSeeGroups: true,
  configs: {} as Record<string, string | null>,
  saves: [] as Record<string, string>[],
}));

vi.mock('@tuturuuu/ui/hooks/use-workspace-config', () => ({
  useWorkspaceConfigs: () => ({
    data: server.configs,
    isError: false,
    isLoading: false,
  }),
}));
vi.mock('@/hooks/use-transaction-categories', () => ({
  useTransactionCategories: () => ({ data: [], isLoading: false }),
}));
vi.mock('@tuturuuu/ui/custom/combobox', () => ({
  Combobox: ({
    onChange,
    options,
    selected,
  }: {
    onChange: (value: string[]) => void;
    options: { label: string; value: string }[];
    selected: string[];
  }) => (
    <fieldset>
      {options.map(({ label, value }) => (
        <button
          aria-pressed={selected.includes(value)}
          key={value}
          onClick={() =>
            onChange(
              selected.includes(value)
                ? selected.filter((id) => id !== value)
                : [...selected, value]
            )
          }
          type="button"
        >
          {label}
        </button>
      ))}
    </fieldset>
  ),
}));
vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn() },
}));
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

const groups = [
  { archived: false, id: 'class', is_guest: false, name: 'Class' },
  { archived: true, id: 'guests', is_guest: true, name: 'Guests' },
];

const newClient = () =>
  new QueryClient({ defaultOptions: { queries: { retry: false } } });

/** Opens the settings with an empty cache, as after a page reload. */
async function openSettings() {
  cleanup();
  render(
    <QueryClientProvider client={newClient()}>
      <InvoiceSettings workspaceId="ws-1" />
    </QueryClientProvider>
  );
  await waitFor(() => expect(screen.getAllByRole('group')).toHaveLength(2));
  const [creation, pending] = screen.getAllByRole('group');
  return { creation: within(creation!), pending: within(pending!) };
}

const isChosen = (list: ReturnType<typeof within>, name: string) =>
  list.getByRole('button', { name }).getAttribute('aria-pressed') === 'true';

async function save() {
  const saved = server.saves.length;
  fireEvent.click(screen.getByRole('button', { name: 'save' }));
  await waitFor(() => expect(server.saves).toHaveLength(saved + 1));
  return server.saves[saved];
}

beforeEach(() => {
  server.canSeeGroups = true;
  server.configs = {};
  server.saves = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(
        input instanceof Request ? input.url : String(input),
        'http://localhost'
      );
      if (url.pathname === '/api/v1/workspaces/ws-1/settings/configs') {
        const updates = JSON.parse(String(init?.body));
        server.saves.push(updates);
        server.configs = { ...server.configs, ...updates };
        return Response.json({});
      }
      expect(url.pathname).toBe('/api/v1/workspaces/ws-1/users/groups');
      if (!server.canSeeGroups) {
        return Response.json({ message: 'Unauthorized' }, { status: 403 });
      }
      const data = groups.filter(
        (group) => url.searchParams.get('status') === 'all' || !group.archived
      );
      return Response.json({ count: data.length, data });
    })
  );
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('excludes an archived group from pending invoices and keeps it after a reload', async () => {
  const { pending } = await openSettings();
  expect(isChosen(pending, GUESTS)).toBe(false);

  fireEvent.click(pending.getByRole('button', { name: GUESTS }));
  expect(await save()).toEqual({ [PENDING]: 'guests' });

  expect(isChosen((await openSettings()).pending, GUESTS)).toBe(true);
});

it('keeps a saved archived group when something else is saved', async () => {
  server.configs = { [PENDING]: 'guests' };
  await openSettings();
  fireEvent.click(
    screen.getByRole('switch', { name: 'hide_blocked_group_members_label' })
  );
  expect(await save()).toEqual({ [HIDE_MEMBERS]: 'true' });

  const { pending } = await openSettings();
  expect(isChosen(pending, GUESTS)).toBe(true);
  fireEvent.click(pending.getByRole('button', { name: 'Class' }));
  expect(await save()).toEqual({ [PENDING]: 'guests,class' });

  const reloaded = (await openSettings()).pending;
  expect(isChosen(reloaded, GUESTS)).toBe(true);
  expect(isChosen(reloaded, 'Class')).toBe(true);
});

it('offers only active groups for blocked invoice creation', async () => {
  server.configs = { [CREATION]: 'class' };
  const { creation } = await openSettings();
  expect(creation.getAllByRole('button')).toHaveLength(1);
  expect(isChosen(creation, 'Class')).toBe(true);
});

it('keeps saved groups that are not in the loaded list', async () => {
  server.configs = { [CREATION]: 'guests', [PENDING]: 'unseen' };
  const { creation, pending } = await openSettings();
  fireEvent.click(creation.getByRole('button', { name: 'Class' }));
  fireEvent.click(pending.getByRole('button', { name: GUESTS }));
  expect(await save()).toEqual({
    [CREATION]: 'guests,class',
    [PENDING]: 'unseen,guests',
  });
});

it('saves another setting without access to the groups', async () => {
  server.canSeeGroups = false;
  server.configs = { [CREATION]: 'class', [PENDING]: 'guests' };
  await openSettings();
  fireEvent.click(
    screen.getByRole('switch', { name: 'hide_blocked_group_members_label' })
  );
  expect(await save()).toEqual({ [HIDE_MEMBERS]: 'true' });
});

it('shows a saved archived group for blocked invoice creation until it is removed', async () => {
  server.configs = { [CREATION]: 'guests' };
  const { creation } = await openSettings();
  expect(isChosen(creation, GUESTS)).toBe(true);
  fireEvent.click(creation.getByRole('button', { name: GUESTS }));
  expect(await save()).toEqual({ [CREATION]: '' });

  const reloaded = (await openSettings()).creation;
  expect(reloaded.queryByRole('button', { name: GUESTS })).toBeNull();
});
