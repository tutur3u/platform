// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { InternalApiError } from '@tuturuuu/internal-api';
import { Dialog } from '@tuturuuu/ui/dialog';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import enMessages from '../../../../../../apps/meet/messages/en.json';
import viMessages from '../../../../../../apps/meet/messages/vi.json';
import { workspaceItemAdapters } from './adapters';
import { WorkspaceItemPicker } from './workspace-item-picker';

// These cases cover the picker while Docs is held; the Docs tab itself is
// covered by workspace-item-picker-docs.test.tsx.
vi.mock('./constants', () => ({ WORKSPACE_ITEM_DOCS_ENABLED: false }));
const listMeetWorkspaceItems = vi.hoisted(() => vi.fn());
vi.mock('@tuturuuu/internal-api/meet-call', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  listMeetWorkspaceItems,
}));

const wsId = '11111111-1111-4111-8111-111111111111';
const unavailable = () =>
  new InternalApiError('Unavailable', 503, 'workspace_item_unavailable');

/** Answers each app from `off` as switched off, the rest with one row. */
function answer(off: readonly string[]) {
  listMeetWorkspaceItems.mockImplementation(
    async (_meetingId: string, query?: { app: string }) => {
      const app = query?.app ?? '';
      if (off.includes(app)) throw unavailable();
      return { wsId, rows: [{ itemId: `${app}-1`, title: `${app} item` }] };
    }
  );
}

function renderPicker(locale: 'en' | 'vi' = 'en') {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider
        locale={locale}
        messages={locale === 'vi' ? viMessages : enMessages}
        onError={(error) => {
          throw error;
        }}
      >
        <Dialog open>
          <WorkspaceItemPicker meetingId="m1" onShared={() => undefined} />
        </Dialog>
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

const tabs = () =>
  screen.queryAllByRole('tab').map((tab) => tab.textContent?.trim());

beforeEach(() => listMeetWorkspaceItems.mockReset());
afterEach(cleanup);

it('offers every app the route serves and no Docs tab while Docs is held', async () => {
  answer([]);
  renderPicker();
  await waitFor(() =>
    expect(listMeetWorkspaceItems).toHaveBeenCalledTimes(
      workspaceItemAdapters.length + 1
    )
  );
  expect(tabs()).toEqual(['Sheets', 'Slides', 'Tasks', 'Calendar']);
  expect(
    listMeetWorkspaceItems.mock.calls.some(([, query]) => query.app === 'docs')
  ).toBe(false);
  expect(screen.queryByText(/is not available yet/)).toBeNull();
});

it('hides the tabs of apps the route answers as unavailable', async () => {
  answer(['sheets', 'slides']);
  renderPicker();
  await waitFor(() => expect(tabs()).toEqual(['Tasks', 'Calendar']));
  expect(
    screen.getByText('Sharing from Sheets and Slides is not available yet')
  ).toBeTruthy();
  expect(await screen.findByText('tasks item')).toBeTruthy();
  expect(
    screen
      .getByRole('textbox', { name: 'Search items' })
      .getAttribute('placeholder')
  ).toBe('Search tasks');
});

it('names the unavailable apps in Vietnamese', async () => {
  answer(['sheets', 'slides']);
  renderPicker('vi');
  expect(
    await screen.findByText('Chưa thể chia sẻ từ Bảng tính và Trình chiếu')
  ).toBeTruthy();
});

it('keeps the tab of an app whose request fails with a bare 503', async () => {
  listMeetWorkspaceItems.mockImplementation(
    async (_meetingId: string, query?: { app: string }) => {
      if (query?.app === 'sheets')
        throw new InternalApiError('Bad gateway', 503);
      return {
        wsId,
        rows: [{ itemId: `${query?.app}-1`, title: `${query?.app} item` }],
      };
    }
  );
  renderPicker();
  await waitFor(() =>
    expect(listMeetWorkspaceItems).toHaveBeenCalledTimes(
      workspaceItemAdapters.length + 1
    )
  );
  expect(tabs()).toEqual(['Sheets', 'Slides', 'Tasks', 'Calendar']);
});

it('names one reason instead of a blank picker when no app is available', async () => {
  answer(['sheets', 'slides', 'tasks', 'calendar']);
  renderPicker();
  expect(
    await screen.findByText('Sharing from this app is not available yet')
  ).toBeTruthy();
  await waitFor(() => expect(tabs()).toEqual([]));
  expect(screen.queryByRole('textbox')).toBeNull();
});

it('waits for availability probes before rendering tabs so unavailable apps never flash and vanish', async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let gated = true;
  listMeetWorkspaceItems.mockImplementation(
    async (_meetingId: string, query?: { app: string }) => {
      if (gated) await gate;
      const app = query?.app ?? '';
      if (app === 'sheets' || app === 'slides') throw unavailable();
      return { wsId, rows: [{ itemId: `${app}-1`, title: `${app} item` }] };
    }
  );
  renderPicker();
  expect(tabs()).toEqual([]);
  expect(screen.queryByRole('button', { name: /New / })).toBeNull();
  expect(screen.getByRole('status')).toBeTruthy();

  gated = false;
  release();

  await waitFor(() => expect(tabs()).toEqual(['Tasks', 'Calendar']));
});
