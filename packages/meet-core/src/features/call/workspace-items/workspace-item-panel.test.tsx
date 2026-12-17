// @vitest-environment jsdom
import {
  focusManager,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { InternalApiError } from '@tuturuuu/internal-api';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import enMessages from '../../../../../../apps/meet/messages/en.json';
import { MeetToolProvider } from '../tools/context';
import { workspaceItemTool } from './definition';
import type { WorkspaceItemInstance } from './types';
import { WorkspaceItemPanel } from './workspace-item-panel';

const api = vi.hoisted(() => ({
  listMeetActivityInstances: vi.fn(),
  updateMeetActivityInstances: vi.fn(),
  listMeetWorkspaceItems: vi.fn(),
  createMeetWorkspaceItem: vi.fn(),
}));
vi.mock('@tuturuuu/internal-api/meet-call', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...api,
}));

const meetingId = 'm1';
const wsId = '11111111-1111-4111-8111-111111111111';
const taskId = '22222222-2222-4222-8222-222222222222';
const instance = (card: WorkspaceItemInstance['card']) =>
  ({
    id: 'i1',
    seriesKey: 's',
    meetingId,
    activityKind: 'workspace-item',
    title: 'Ship v1',
    externalResourceId: `tasks:${taskId}`,
    metadata: {},
    isActive: true,
    createdAt: '',
    updatedAt: '',
    lastUsedAt: '',
    card,
  }) as WorkspaceItemInstance;
const fullCard = {
  access: 'full' as const,
  app: 'tasks' as const,
  itemKind: 'task' as const,
  title: 'Ship v1',
  href: `https://tasks.example.test/ws/tasks/${taskId}`,
};
const listed = (
  canManage: boolean,
  active: WorkspaceItemInstance | null = null
) => ({
  canManage,
  seriesKey: 's',
  activeInstanceId: active?.id ?? null,
  instances: active ? [active] : [],
});

function renderPanel(
  role: {
    canManage?: boolean;
    runs?: boolean;
    guest?: boolean;
    sendRoomMessage?: (text: string) => Promise<unknown>;
  } = {}
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider
        locale="en"
        messages={enMessages}
        onError={(error) => {
          throw error;
        }}
      >
        <MeetToolProvider
          value={{
            meetingId,
            accountId: 'self',
            requiresAccount: role.guest === true,
            enabled: true,
            canManage: role.canManage === true,
            canRunActivities: role.runs === true,
            sendRoomMessage: role.sendRoomMessage,
            close: () => undefined,
          }}
        >
          <WorkspaceItemPanel meetingId={meetingId} />
        </MeetToolProvider>
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset();
});
afterEach(cleanup);

it('registers as the Workspace tool', () => {
  expect(workspaceItemTool).toMatchObject({
    id: 'workspace-item',
    label: 'meet.call.workspace_items.title',
  });
});

it('shows a participant the card and never the picker or host controls', async () => {
  api.listMeetActivityInstances.mockResolvedValue(
    listed(false, instance(fullCard))
  );
  renderPanel();
  expect(await screen.findByRole('link', { name: 'Open' })).toBeTruthy();
  expect(api.listMeetActivityInstances).toHaveBeenCalledWith(
    meetingId,
    'workspace-item'
  );
  expect(screen.queryByRole('button', { name: 'Switch item' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(api.listMeetWorkspaceItems).not.toHaveBeenCalled();
});

it('offers no launcher to a non-runner even when the server would', async () => {
  api.listMeetActivityInstances.mockResolvedValue(listed(true));
  renderPanel();
  expect(await screen.findByText('No item shared')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'New doc' })).toBeNull();
  cleanup();
  // A runner the server does not let manage gets no picker either.
  api.listMeetActivityInstances.mockResolvedValue(listed(false));
  renderPanel({ canManage: true });
  expect(await screen.findByText('No item shared')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'New doc' })).toBeNull();
});

it('shows a signed-out guest only the generic card without asking the server', () => {
  renderPanel({ guest: true, canManage: true });
  expect(screen.getByText('A workspace item was shared')).toBeTruthy();
  expect(screen.queryByRole('link')).toBeNull();
  expect(api.listMeetActivityInstances).not.toHaveBeenCalled();
});

it('names the reason when the Workspace activity is not available yet', async () => {
  api.listMeetActivityInstances.mockRejectedValue(
    new InternalApiError('Unavailable', 503, 'workspace_item_unavailable')
  );
  renderPanel({ runs: true });
  expect(
    await screen.findByText('Sharing from this app is not available yet')
  ).toBeTruthy();
});

it('lets a runner pick a task, then links and switches to it', async () => {
  api.listMeetActivityInstances.mockResolvedValue(listed(true));
  api.listMeetWorkspaceItems.mockResolvedValue({
    wsId,
    rows: [{ itemId: taskId, title: 'Ship v1', subtitle: 'Launch board' }],
  });
  api.updateMeetActivityInstances
    .mockResolvedValueOnce({ instance: instance(fullCard) })
    .mockResolvedValueOnce({ instance: instance(fullCard) });
  renderPanel({ runs: true });
  // The launcher opens existing items right on the stage, no dialog.
  expect(await screen.findByRole('tab', { name: 'Calendar' })).toBeTruthy();
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Tasks' }));
  expect(
    screen
      .getByRole('textbox', { name: 'Search items' })
      .getAttribute('placeholder')
  ).toBe('Search tasks');
  expect(await screen.findByText('Launch board')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /Ship v1/ }));
  await waitFor(() =>
    expect(api.updateMeetActivityInstances).toHaveBeenCalledTimes(2)
  );
  expect(api.updateMeetActivityInstances.mock.calls[0]).toEqual([
    meetingId,
    {
      action: 'link',
      activityKind: 'workspace-item',
      title: 'task',
      externalResourceId: `tasks:${taskId}`,
      metadata: { app: 'tasks', itemKind: 'task', wsId, itemId: taskId },
    },
  ]);
  expect(api.updateMeetActivityInstances.mock.calls[1]).toEqual([
    meetingId,
    { action: 'switch', instanceId: 'i1' },
  ]);
});

it('gives the launcher one reason for each empty or refused list', async () => {
  api.listMeetActivityInstances.mockResolvedValue(listed(true));
  api.listMeetWorkspaceItems.mockResolvedValue({ wsId, rows: [] });
  renderPanel({ canManage: true });
  expect(await screen.findByText('Nothing to share here yet')).toBeTruthy();
  api.listMeetWorkspaceItems.mockRejectedValue(
    new InternalApiError('Forbidden', 403, 'workspace_item_forbidden')
  );
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Calendar' }));
  expect(
    await screen.findByText("You can't share items from this app")
  ).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
});

it('lists the calendar agenda before events and shares it as the workspace', async () => {
  api.listMeetActivityInstances.mockResolvedValue(listed(true));
  api.listMeetWorkspaceItems.mockResolvedValue({ wsId, rows: [] });
  api.updateMeetActivityInstances.mockResolvedValue({
    instance: instance(fullCard),
  });
  renderPanel({ canManage: true });
  fireEvent.mouseDown(await screen.findByRole('tab', { name: 'Calendar' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Agenda' }));
  await waitFor(() =>
    expect(api.updateMeetActivityInstances.mock.calls[0]?.[1]).toMatchObject({
      externalResourceId: `calendar:${wsId}`,
      metadata: { app: 'calendar', itemKind: 'agenda', wsId, itemId: wsId },
    })
  );
});

it('creates a doc without a visibility and a slide deck with the chosen one', async () => {
  api.listMeetActivityInstances.mockResolvedValue(listed(true));
  api.listMeetWorkspaceItems.mockResolvedValue({ wsId, rows: [] });
  api.createMeetWorkspaceItem.mockResolvedValue({
    instance: instance(fullCard),
  });
  renderPanel({ runs: true });
  fireEvent.click(await screen.findByRole('button', { name: 'New doc' }));
  expect(screen.queryByRole('radio', { name: 'Only me' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Create & open' }));
  await waitFor(() =>
    expect(api.createMeetWorkspaceItem).toHaveBeenCalledWith(meetingId, {
      app: 'docs',
      title: 'Untitled document',
    })
  );
  fireEvent.click(screen.getByRole('button', { name: 'New slide deck' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), {
    target: { value: 'Kickoff' },
  });
  fireEvent.click(screen.getByRole('radio', { name: 'Only me' }));
  fireEvent.click(screen.getByRole('button', { name: 'Create & open' }));
  await waitFor(() =>
    expect(api.createMeetWorkspaceItem).toHaveBeenLastCalledWith(meetingId, {
      app: 'slides',
      title: 'Kickoff',
      visibility: 'restricted',
    })
  );
});

it('lets a viewer without access ask the room once, naming nothing about the item', async () => {
  api.listMeetActivityInstances.mockResolvedValue(
    listed(false, instance({ access: 'generic' }))
  );
  const sendRoomMessage = vi.fn().mockResolvedValue(undefined);
  renderPanel({ sendRoomMessage });
  fireEvent.click(
    await screen.findByRole('button', { name: 'Request access' })
  );
  expect(await screen.findByText('Access request sent')).toBeTruthy();
  expect(sendRoomMessage).toHaveBeenCalledTimes(1);
  expect(sendRoomMessage.mock.calls[0]?.[0]).not.toContain('Ship v1');
  expect(screen.queryByText('Ship v1')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Request access' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Check access' })).toBeTruthy();
});

it('shows an outside attendee who receives 403 the access-required state with Request access', async () => {
  api.listMeetActivityInstances.mockRejectedValue(
    new InternalApiError('Forbidden', 403, 'workspace_item_forbidden')
  );
  const sendRoomMessage = vi.fn().mockResolvedValue(undefined);
  renderPanel({ sendRoomMessage });
  expect(await screen.findByText('A workspace item was shared')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Request access' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Check access' })).toBeTruthy();
});

it('never renders create cards or tabs while availability probes are still pending', async () => {
  api.listMeetActivityInstances.mockResolvedValue(listed(true));
  const pending: Array<() => void> = [];
  api.listMeetWorkspaceItems.mockImplementation(
    (_meetingId: string, query?: { app: string }) =>
      new Promise((resolve, reject) => {
        pending.push(() => {
          if (query?.app === 'sheets' || query?.app === 'slides') {
            reject(
              new InternalApiError(
                'Unavailable',
                503,
                'workspace_item_unavailable'
              )
            );
          } else {
            resolve({ wsId, rows: [] });
          }
        });
      })
  );
  renderPanel({ runs: true });
  await waitFor(() => expect(pending.length).toBeGreaterThan(0));
  expect(screen.queryByRole('button', { name: 'New slide deck' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'New sheet' })).toBeNull();
  expect(screen.queryByRole('tab', { name: 'Slides' })).toBeNull();
  expect(screen.queryByRole('tab', { name: 'Sheets' })).toBeNull();
  expect(screen.getByRole('status')).toBeTruthy();

  for (const settle of pending) settle();

  expect(await screen.findByRole('button', { name: 'New doc' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'New slide deck' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'New sheet' })).toBeNull();
});

it('scrolls the whole launcher as one area, with its end padding inside', async () => {
  api.listMeetActivityInstances.mockResolvedValue(listed(true));
  api.listMeetWorkspaceItems.mockResolvedValue({
    wsId,
    rows: [{ itemId: taskId, title: 'Ship v1' }],
  });
  const { container } = renderPanel({ runs: true });
  const item = await screen.findByText('Ship v1');
  // A nested scroller, or a child that shrinks, would squeeze the list to
  // nothing on a phone, where the create cards alone can fill the pane.
  const scrollers = container.querySelectorAll('[class*="overflow-y-auto"]');
  // The app tabs scroll on their own instead of widening a narrow pane.
  expect(screen.getByRole('tablist').className).toContain('overflow-x-auto');
  expect(scrollers).toHaveLength(1);
  expect(scrollers[0]?.className).not.toContain('overflow-hidden');
  const content = item.closest('[data-activity-flush]');
  expect(content?.parentElement).toBe(scrollers[0]);
  expect(content?.className).toMatch(/(^| )shrink-0( |$)/);
  expect(content?.className).toMatch(/(^| )p-4( |$)/);
  expect(
    content?.contains(screen.getByRole('button', { name: 'New doc' }))
  ).toBe(true);
});

it('takes a runner back to the launcher to pick again, with no dialog', async () => {
  api.listMeetActivityInstances.mockResolvedValue(
    listed(true, instance(fullCard))
  );
  api.listMeetWorkspaceItems.mockResolvedValue({
    wsId,
    rows: [{ itemId: taskId, title: 'Ship v1', subtitle: 'Launch board' }],
  });
  api.updateMeetActivityInstances.mockResolvedValue({
    instance: instance(fullCard),
  });
  renderPanel({ runs: true });
  const switchLabel = enMessages.meet.call.workspace_items.actions.switch;
  const openTitle = enMessages.meet.call.workspace_items.launcher.open_title;
  const toggle = await screen.findByRole('button', { name: switchLabel });
  expect(toggle.getAttribute('aria-pressed')).toBe('false');
  toggle.focus();
  fireEvent.click(toggle);
  expect(await screen.findByText(openTitle)).toBeTruthy();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(
    screen
      .getByRole('button', { name: switchLabel })
      .getAttribute('aria-pressed')
  ).toBe('true');
  // The same button, so a keyboard user keeps their place.
  expect(document.activeElement).toBe(toggle);
  // Pressing it again goes back to the shared item unchanged.
  fireEvent.click(screen.getByRole('button', { name: switchLabel }));
  expect(await screen.findByRole('link', { name: 'Open' })).toBeTruthy();
  expect(screen.queryByText(openTitle)).toBeNull();
  // Picking an item shares it and leaves the launcher.
  fireEvent.click(screen.getByRole('button', { name: switchLabel }));
  fireEvent.mouseDown(await screen.findByRole('tab', { name: 'Tasks' }));
  fireEvent.click(await screen.findByRole('button', { name: /Ship v1/ }));
  await waitFor(() =>
    expect(api.updateMeetActivityInstances).toHaveBeenCalled()
  );
  await waitFor(() => expect(screen.queryByText(openTitle)).toBeNull());
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('shows a runner who is re-picking the new card when someone else shares an item', async () => {
  api.listMeetActivityInstances.mockResolvedValue(
    listed(true, instance(fullCard))
  );
  api.listMeetWorkspaceItems.mockResolvedValue({ wsId, rows: [] });
  renderPanel({ runs: true });
  const switchLabel = enMessages.meet.call.workspace_items.actions.switch;
  const openTitle = enMessages.meet.call.workspace_items.launcher.open_title;
  fireEvent.click(await screen.findByRole('button', { name: switchLabel }));
  expect(await screen.findByText(openTitle)).toBeTruthy();
  api.listMeetActivityInstances.mockResolvedValue(
    listed(true, {
      ...instance({ ...fullCard, title: 'Roadmap' }),
      id: 'i2',
      title: 'Roadmap',
    })
  );
  focusManager.setFocused(false);
  focusManager.setFocused(true);
  await waitFor(() => expect(screen.queryByText(openTitle)).toBeNull());
  expect((await screen.findAllByText('Roadmap')).length).toBeGreaterThan(0);
  expect(
    screen
      .getByRole('button', { name: switchLabel })
      .getAttribute('aria-pressed')
  ).toBe('false');
  focusManager.setFocused(undefined);
});

it('hides the external Open in Slides link when the card has no standalone href', async () => {
  api.listMeetActivityInstances.mockResolvedValue(
    listed(
      true,
      instance({
        access: 'full',
        app: 'slides',
        itemKind: 'deck',
        title: 'Kickoff',
        href: '',
      })
    )
  );
  renderPanel({ runs: true });
  expect(await screen.findByText('Kickoff')).toBeTruthy();
  expect(screen.queryByRole('link', { name: /Open in/ })).toBeNull();
});
