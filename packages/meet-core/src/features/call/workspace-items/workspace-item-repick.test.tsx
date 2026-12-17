// @vitest-environment jsdom
import {
  focusManager,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import {
  createWorksheet,
  serializeSheetContent,
} from '@tuturuuu/ui/office/lib/office-content';
import type { SheetsWorkbook } from '@tuturuuu/ui/office/sheets/workbook-model';
import { InternalApiError } from '@tuturuuu/internal-api';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import { MeetToolProvider } from '../tools/context';
import type { WorkspaceItemInstance } from './types';
import { WorkspaceItemPanel } from './workspace-item-panel';

const api = vi.hoisted(() => ({
  listMeetActivityInstances: vi.fn(),
  listMeetWorkspaceItems: vi.fn(),
  getMeetWorkspaceItemContent: vi.fn(),
  saveMeetWorkspaceItemContent: vi.fn(),
}));
vi.mock('@tuturuuu/internal-api/meet-call', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...api,
}));
// The grid itself is covered in packages/ui; this stands in for one edit.
vi.mock('@tuturuuu/ui/office/sheets/sheets-workbook-editor', () => ({
  SheetsWorkbookEditor: ({
    value,
    onChange,
  }: {
    value: SheetsWorkbook;
    onChange: (next: SheetsWorkbook) => void;
  }) => (
    <input
      aria-label="Sheet name"
      value={value.sheets[0]?.name ?? ''}
      onChange={(event) =>
        onChange({
          ...value,
          sheets: value.sheets.map((sheet, index) =>
            index === 0 ? { ...sheet, name: event.target.value } : sheet
          ),
        })
      }
    />
  ),
}));

const t = messages.meet.call.workspace_items;
const wsId = '11111111-1111-4111-8111-111111111111';
const href = 'https://office.example.test/item';

const shared = (id: string, card: WorkspaceItemInstance['card']) => ({
  canManage: true,
  seriesKey: 's',
  activeInstanceId: id,
  instances: [
    {
      id,
      seriesKey: 's',
      meetingId: 'm1',
      activityKind: 'workspace-item',
      title: 'item',
      externalResourceId: `item:${id}`,
      metadata: {},
      isActive: true,
      createdAt: '',
      updatedAt: '',
      lastUsedAt: '',
      card,
    },
  ],
});
const sheet = (id: string) =>
  shared(id, {
    access: 'full',
    app: 'sheets',
    itemKind: 'sheet',
    title: 'Budget',
    href,
  });
const task = (id: string, title: string) =>
  shared(id, { access: 'full', app: 'tasks', itemKind: 'task', title, href });

function renderPanel() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <MeetToolProvider
          value={{
            meetingId: 'm1',
            accountId: 'self',
            requiresAccount: false,
            enabled: true,
            canManage: true,
            canRunActivities: true,
            close: () => undefined,
          }}
        >
          <WorkspaceItemPanel meetingId="m1" />
        </MeetToolProvider>
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

function refocus() {
  act(() => {
    focusManager.setFocused(false);
    focusManager.setFocused(true);
  });
}
const pressSwitch = async () =>
  fireEvent.click(
    await screen.findByRole('button', { name: t.actions.switch })
  );

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset();
  api.listMeetWorkspaceItems.mockResolvedValue({ wsId, rows: [] });
});
afterEach(() => {
  cleanup();
  focusManager.setFocused(undefined);
});

function openSheet() {
  const first = createWorksheet('sheet-1', 'Q1');
  api.listMeetActivityInstances.mockResolvedValue(sheet('i1'));
  api.getMeetWorkspaceItemContent.mockResolvedValue({
    app: 'sheets',
    itemKind: 'sheet',
    instanceId: 'i1',
    wsId,
    itemId: 'i1',
    title: 'Budget',
    href,
    personal: false,
    access: { canEdit: true },
    item: {
      id: 'i1',
      kind: 'sheet',
      title: 'Budget',
      content: serializeSheetContent({
        sheets: [first],
        activeSheetId: first.id,
      }),
      contentSchema: 'sheet',
      contentSchemaVersion: 1,
      revision: 1,
      visibility: 'workspace',
      updatedAt: '2026-12-17T00:00:00.000Z',
    },
  });
}

it('keeps unsaved edits to the open Sheet while its runner looks for another item', async () => {
  openSheet();
  renderPanel();
  fireEvent.change(await screen.findByLabelText('Sheet name'), {
    target: { value: 'Q1 draft' },
  });

  await pressSwitch();
  expect(await screen.findByText(t.launcher.open_title)).toBeTruthy();
  // Out of sight and out of reach behind the launcher, but still mounted.
  expect(screen.queryByRole('textbox', { name: 'Sheet name' })).toBeNull();

  await pressSwitch();
  expect(screen.queryByText(t.launcher.open_title)).toBeNull();
  expect(
    screen.getByRole<HTMLInputElement>('textbox', { name: 'Sheet name' }).value
  ).toBe('Q1 draft');
  expect(api.saveMeetWorkspaceItemContent).not.toHaveBeenCalled();
});

it('does not reopen the launcher when the item it started from is shared again', async () => {
  api.listMeetActivityInstances.mockResolvedValue(task('i1', 'Ship v1'));
  renderPanel();
  await pressSwitch();
  expect(await screen.findByText(t.launcher.open_title)).toBeTruthy();

  api.listMeetActivityInstances.mockResolvedValue(task('i2', 'Roadmap'));
  refocus();
  expect((await screen.findAllByText('Roadmap')).length).toBeGreaterThan(0);

  api.listMeetActivityInstances.mockResolvedValue(task('i1', 'Ship v1'));
  refocus();
  await waitFor(() => expect(screen.queryByText('Roadmap')).toBeNull());
  expect((await screen.findAllByText('Ship v1')).length).toBeGreaterThan(0);
  expect(screen.queryByText(t.launcher.open_title)).toBeNull();
});

it.each([
  ['no answer', new Error('offline')],
  ['a timeout', new InternalApiError('Timeout', 408)],
])(
  'keeps the open Sheet and its unsaved edits when a background refresh gets %s',
  async (_, error) => {
    openSheet();
    renderPanel();
    fireEvent.change(await screen.findByLabelText('Sheet name'), {
      target: { value: 'Q1 draft' },
    });
    const reads = api.listMeetActivityInstances.mock.calls.length;
    api.listMeetActivityInstances.mockRejectedValue(error);
    refocus();
    await waitFor(
      () =>
        expect(api.listMeetActivityInstances.mock.calls.length).toBeGreaterThan(
          reads
        ),
      { timeout: 4000 }
    );
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(screen.queryByText(t.errors.failed)).toBeNull();
    expect(screen.getByLabelText<HTMLInputElement>('Sheet name').value).toBe(
      'Q1 draft'
    );
  }
);

it('keeps a removed viewer out of the item when later refreshes fail another way', async () => {
  api.listMeetActivityInstances.mockResolvedValue(task('i1', 'Ship v1'));
  renderPanel();
  expect((await screen.findAllByText('Ship v1')).length).toBeGreaterThan(0);
  const failNext = async (error: Error) => {
    const reads = api.listMeetActivityInstances.mock.calls.length;
    api.listMeetActivityInstances.mockRejectedValue(error);
    refocus();
    await waitFor(() =>
      expect(api.listMeetActivityInstances.mock.calls.length).toBeGreaterThan(
        reads
      )
    );
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  };

  await failNext(
    new InternalApiError('Forbidden', 403, 'workspace_item_forbidden')
  );
  expect(screen.queryByText('Ship v1')).toBeNull();
  await failNext(new InternalApiError('Server error', 503));
  await failNext(new Error('offline'));
  expect(screen.queryByText('Ship v1')).toBeNull();
  expect(screen.queryByRole('link')).toBeNull();
  expect(screen.queryByRole('button', { name: t.actions.switch })).toBeNull();

  // Access given back shows the item again on the next good read.
  api.listMeetActivityInstances.mockResolvedValue(task('i1', 'Ship v1'));
  refocus();
  expect((await screen.findAllByText('Ship v1')).length).toBeGreaterThan(0);
});

it.each([401, 404])(
  'replaces an open item when the list answers %i',
  async (status) => {
    api.listMeetActivityInstances.mockResolvedValue(task('i1', 'Ship v1'));
    renderPanel();
    expect((await screen.findAllByText('Ship v1')).length).toBeGreaterThan(0);
    api.listMeetActivityInstances.mockRejectedValue(
      new InternalApiError('Gone', status)
    );
    refocus();
    expect(await screen.findByText(t.errors.failed)).toBeTruthy();
    expect(screen.queryByText('Ship v1')).toBeNull();
  }
);

it('keeps the editor closed after a refusal while its content fails another way', async () => {
  openSheet();
  renderPanel();
  expect(await screen.findByLabelText('Sheet name')).toBeTruthy();
  for (const error of [
    new InternalApiError('Forbidden', 403, 'workspace_item_forbidden'),
    new InternalApiError('Server error', 429),
  ]) {
    const reads = api.getMeetWorkspaceItemContent.mock.calls.length;
    api.getMeetWorkspaceItemContent.mockRejectedValue(error);
    refocus();
    // Any retry is over once reads stop and the query settles.
    await waitFor(() =>
      expect(api.getMeetWorkspaceItemContent.mock.calls.length).toBeGreaterThan(
        reads
      )
    );
    await act(() => new Promise((resolve) => setTimeout(resolve, 1500)));
    expect(screen.queryByLabelText('Sheet name')).toBeNull();
  }
});
