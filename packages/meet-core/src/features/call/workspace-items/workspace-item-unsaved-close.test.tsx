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
import {
  createWorksheet,
  serializeSheetContent,
  serializeSlidesContent,
} from '@tuturuuu/ui/office/lib/office-content';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import { StageLayoutView } from '../stage-layout/stage-layout-view';
import { useStageLayout } from '../stage-layout/use-stage-layout';
import { MeetToolProvider } from '../tools/context';
import { WorkspaceItemPanel } from './workspace-item-panel';

vi.mock('../prejoin/prejoin-context', () => ({ useMeetUxV2: () => true }));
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

const copy = messages.meet.call.stage_layout;
const wsId = '11111111-1111-4111-8111-111111111111';
const href = 'https://office.example.test/item';
const workbooks = [
  createWorksheet('sheet-1', 'Q1'),
  createWorksheet('sheet-2', 'Q2'),
];

function share(app: 'slides' | 'sheets', canEdit: boolean) {
  const itemKind = app === 'slides' ? 'slides' : 'sheet';
  api.listMeetActivityInstances.mockResolvedValue({
    canManage: false,
    seriesKey: 's',
    activeInstanceId: 'i1',
    instances: [
      {
        id: 'i1',
        seriesKey: 's',
        meetingId: 'm1',
        activityKind: 'workspace-item',
        title: 'item',
        externalResourceId: 'item:i1',
        metadata: {},
        isActive: true,
        createdAt: '',
        updatedAt: '',
        lastUsedAt: '',
        card: { access: 'full', app, itemKind, title: 'Kickoff', href },
      },
    ],
  });
  api.getMeetWorkspaceItemContent.mockResolvedValue({
    app,
    itemKind,
    instanceId: 'i1',
    wsId,
    itemId: 'i1',
    title: 'Kickoff',
    href,
    personal: false,
    access: { canEdit },
    item: {
      id: 'i1',
      kind: itemKind,
      title: 'Kickoff',
      content:
        app === 'slides'
          ? serializeSlidesContent('# Opening')
          : serializeSheetContent({
              sheets: workbooks,
              activeSheetId: 'sheet-1',
            }),
      contentSchema: itemKind,
      contentSchemaVersion: 1,
      revision: 1,
      visibility: 'workspace',
      updatedAt: '2026-12-17T00:00:00.000Z',
    },
  });
}

const id = 'tool:workspace-item';
let layout: ReturnType<typeof useStageLayout>;
function Harness() {
  layout = useStageLayout({
    accountId: 'self',
    meetingId: 'm1',
    isAvailable: () => true,
    tier: 'desktop',
  });
  return (
    <StageLayoutView
      controller={layout}
      peopleCount={2}
      stage={<p>people</p>}
      activities={layout.openIds.map((open) => ({
        id: open,
        title: 'Workspace',
        icon: () => null,
        content: <WorkspaceItemPanel meetingId="m1" />,
      }))}
    />
  );
}

function openActivity(app: 'slides' | 'sheets', canEdit = true) {
  share(app, canEdit);
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <NextIntlClientProvider locale="en" messages={messages}>
        <MeetToolProvider
          value={{
            meetingId: 'm1',
            accountId: 'self',
            requiresAccount: false,
            enabled: true,
            canManage: false,
            canRunActivities: false,
            close: () => undefined,
          }}
        >
          <Harness />
        </MeetToolProvider>
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  act(() => layout.open(id));
}

const pressX = () =>
  fireEvent.click(screen.getByRole('button', { name: 'Close Workspace' }));
const deck = () =>
  screen.findByRole<HTMLTextAreaElement>(
    'textbox',
    { name: /source/i },
    { timeout: 5000 }
  );
const asked = () =>
  screen.queryByRole('alertdialog', { name: copy.close_unsaved_title });

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset();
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
  localStorage.clear();
  vi.unstubAllGlobals();
});

it('closes a Slide deck in one tap while nothing is unsaved', async () => {
  openActivity('slides');
  await deck();
  pressX();
  expect(asked()).toBeNull();
  expect(layout.openIds).toEqual([]);
});

it('asks once before the X drops unsaved Slide edits, and keeps them on Keep editing', async () => {
  openActivity('slides');
  fireEvent.change(await deck(), { target: { value: '# New opening' } });

  pressX();
  expect(asked()?.textContent).toContain('Kickoff');
  fireEvent.click(screen.getByRole('button', { name: copy.keep_editing }));
  await waitFor(() => expect(asked()).toBeNull());
  expect((await deck()).value).toBe('# New opening');

  pressX();
  fireEvent.click(screen.getByRole('button', { name: copy.close_unsaved }));
  expect(layout.openIds).toEqual([]);
});

it('stops asking once the Slide deck is saved', async () => {
  api.saveMeetWorkspaceItemContent.mockResolvedValue({
    status: 'saved',
    revision: 2,
  });
  openActivity('slides');
  fireEvent.change(await deck(), { target: { value: '# New opening' } });
  fireEvent.click(screen.getByRole('button', { name: /^save/i }));
  await waitFor(() =>
    expect(api.saveMeetWorkspaceItemContent).toHaveBeenCalledOnce()
  );
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  pressX();
  expect(asked()).toBeNull();
  expect(layout.openIds).toEqual([]);
});

it('after a failed save, asks only while the Slide deck still differs', async () => {
  api.saveMeetWorkspaceItemContent.mockRejectedValue(new Error('offline'));
  openActivity('slides');
  const original = (await deck()).value;
  fireEvent.change(await deck(), { target: { value: '# New opening' } });
  fireEvent.click(screen.getByRole('button', { name: /^save/i }));
  await waitFor(() =>
    expect(api.saveMeetWorkspaceItemContent).toHaveBeenCalledOnce()
  );
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  pressX();
  expect(asked()).not.toBeNull();
  fireEvent.click(screen.getByRole('button', { name: copy.keep_editing }));
  await waitFor(() => expect(asked()).toBeNull());

  fireEvent.change(await deck(), { target: { value: original } });
  pressX();
  expect(asked()).toBeNull();
  expect(layout.openIds).toEqual([]);
});

it('asks before the X drops unsaved Sheet edits', async () => {
  openActivity('sheets');
  fireEvent.click(
    await screen.findByRole('button', { name: /add sheet/i }, { timeout: 5000 })
  );
  pressX();
  expect(asked()).not.toBeNull();
  expect(layout.openIds).toEqual([id]);
});

it.each([
  ['a viewer', false],
  ['an editor', true],
])(
  'closes a Sheet in one tap after %s only switched sheet tabs',
  async (_who, canEdit) => {
    openActivity('sheets', canEdit);
    const tab = (name: string) =>
      screen.findByRole('tab', { name }, { timeout: 5000 });
    fireEvent.click(await tab('Q2'));
    expect((await tab('Q2')).getAttribute('aria-selected')).toBe('true');
    fireEvent.click(await tab('Q1'));
    pressX();
    expect(asked()).toBeNull();
    expect(layout.openIds).toEqual([]);
  }
);
