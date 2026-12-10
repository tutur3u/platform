import { act, fireEvent, render, screen } from '@testing-library/react';
import type { JSONContent } from '@tiptap/react';
import { resetRealtimeVerificationAvailability } from '@tuturuuu/ui/custom/realtime-verification';
import { useRef, useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DescriptionSyncNotice } from '../components/description-sync-notice';
import { TaskSyncStatus } from '../components/task-sync-status';
import {
  createTaskDescriptionPersistenceGuardState,
  serializeTaskDescriptionPersistenceSnapshot,
} from '../utils';
import { useTaskDescriptionClose } from './use-task-description-close';
import { useTaskDescriptionFallback } from './use-task-description-fallback';
import { useTaskDescriptionLiveSync } from './use-task-description-live-sync';
import { useTaskReloadGuard } from './use-task-reload-guard';

const save = vi.hoisted(() => vi.fn());
vi.mock('../utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils')>()),
  saveAndVerifyYjsDescriptionToDatabase: save,
}));
// The provider after a step-up refusal: hydrated, blocked, never connected.
vi.mock('@tuturuuu/ui/hooks/use-yjs-collaboration', () => ({
  useYjsCollaboration: () => ({
    doc: null,
    awareness: null,
    provider: null,
    synced: false,
    hydrated: true,
    hydrationFailed: false,
    connected: false,
    connectionState: 'blocked',
    lastJoinFailure: { kind: 'challenge', status: 403, message: 'blocked' },
    retryConnection: vi.fn(),
  }),
}));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@tuturuuu/ui/tooltip', () => ({
  Tooltip: ({ children }: { children: React.ReactNode }) => children,
  TooltipTrigger: ({ children }: { children: React.ReactNode }) => children,
  TooltipContent: () => null,
}));

const doc = (text: string): JSONContent => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});
const stored = serializeTaskDescriptionPersistenceSnapshot(doc('stored'));
const reload = vi.fn();
const flush = vi.fn(() => doc('unsaved'));

/**
 * The task dialog's wiring after the 2.5 s board-data fallback while sync is
 * blocked and the check cannot render: the real close persistence feeds the
 * Reload guard that both notices use.
 */
const editedRef = { current: false };

function Dialog() {
  const taskId = 'task-1';
  const [fallbackTaskId, setFallbackTaskId] = useState<string>();
  const sync = useTaskDescriptionLiveSync({
    taskId,
    isOpen: true,
    isCreateMode: false,
    realtimeEnabled: true,
    fallbackTaskId,
    setFallbackTaskId,
    editedRef,
    user: { id: 'u', name: 'U', color: 'blue' },
    workspaceTier: 'PRO',
    loadDocumentState: async () => null,
    saveDocumentState: async () => true,
  });
  const realtime = fallbackTaskId !== taskId;
  useTaskDescriptionFallback({
    taskId: realtime ? taskId : undefined,
    ready: sync.hydrated && sync.connected,
    hydrationFailed: sync.hydrationFailed,
    setFallbackTaskId,
  });
  const { persistTaskDescriptionOnClose } = useTaskDescriptionClose({
    isCreateMode: false,
    descriptionEditedRef: editedRef,
    taskId,
    effectiveTaskWsId: 'ws-1',
    editorInstance: null,
    boardId: 'board-1',
    queryClient: {} as never,
    confirmSavedDescription: vi.fn(),
    closeBlockedByOverflowRef: useRef(false),
    descriptionPersistenceGuardRef: useRef(
      createTaskDescriptionPersistenceGuardState({
        persistedDescription: stored ?? null,
        trustPersistedDescription: true,
      })
    ),
    flushEditorPendingRef: useRef(flush),
    persistedDescriptionRef: useRef(stored ?? null),
    setShowDescriptionOverflowWarning: vi.fn(),
  });
  const guard = useTaskReloadGuard({
    persistDescription: persistTaskDescriptionOnClose,
    reload,
  });
  return (
    <>
      <span data-testid="fallback">{String(sync.isDescriptionFallback)}</span>
      <span data-testid="confirm">{String(guard.confirmDiscardOpen)}</span>
      <button type="button" onClick={guard.discardAndReload}>
        discard
      </button>
      <TaskSyncStatus
        synced={sync.liveSynced}
        connected={sync.liveConnected}
        connectionState={sync.connectionState}
        descriptionFallback={sync.isDescriptionFallback}
        onRetryConnection={sync.retryConnection}
        onReload={guard.requestReload}
      />
      <DescriptionSyncNotice
        allowYjsSync={realtime}
        isYjsSyncing={false}
        isYjsConnected={false}
        isYjsHydrationFailed={false}
        connectionState={sync.connectionState}
        onRetry={sync.retryConnection}
        onReload={guard.requestReload}
      />
    </>
  );
}

function openBlockedFallback(edited: boolean) {
  render(<Dialog />);
  act(() => {
    vi.advanceTimersByTime(2_500);
  });
  expect(screen.getByTestId('fallback').textContent).toBe('true');
  // The user edits the board-data description while sync stays blocked.
  editedRef.current = edited;
  expect(screen.getByTestId('task-sync-status').dataset.state).toBe(
    'sync_stopped'
  );
  const buttons = screen.getAllByRole('button', { name: /reload_page/ });
  expect(buttons).toHaveLength(2);
  return buttons;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv('NEXT_PUBLIC_TURNSTILE_SITE_KEY', '');
  save.mockReset();
  reload.mockReset();
  flush.mockClear();
  editedRef.current = false;
});
afterEach(() => {
  resetRealtimeVerificationAvailability?.();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it.each([
  ['header', 0],
  ['description', 1],
])(
  'the %s Reload saves an unsaved fallback edit and reloads only once it is verified',
  async (_surface, index) => {
    let verify!: (persisted: boolean) => void;
    save.mockImplementation(
      () =>
        new Promise<boolean>((resolve) => {
          verify = resolve;
        })
    );
    const buttons = openBlockedFallback(true);
    fireEvent.click(buttons[index]!);
    await act(async () => {});
    expect(flush).toHaveBeenCalled();
    expect(save).toHaveBeenCalledOnce();
    expect(save.mock.calls[0]![0].getContent()).toEqual(doc('unsaved'));
    expect(reload).not.toHaveBeenCalled();
    await act(async () => verify(true));
    expect(reload).toHaveBeenCalledOnce();
  }
);

it.each([
  ['header', 0],
  ['description', 1],
])(
  'the %s Reload asks before discarding an edit it could not save',
  async (_surface, index) => {
    save.mockResolvedValue(false);
    const buttons = openBlockedFallback(true);
    fireEvent.click(buttons[index]!);
    await act(async () => {});
    expect(save).toHaveBeenCalledOnce();
    expect(reload).not.toHaveBeenCalled();
    expect(screen.getByTestId('confirm').textContent).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'discard' }));
    expect(reload).toHaveBeenCalledOnce();
  }
);

it('a failed save never reloads on its own', async () => {
  save.mockRejectedValue(new Error('offline'));
  const [header] = openBlockedFallback(true);
  fireEvent.click(header!);
  await act(async () => {});
  expect(reload).not.toHaveBeenCalled();
  expect(screen.getByTestId('confirm').textContent).toBe('true');
});

it('reloads at once when the description has no edit', async () => {
  const [header] = openBlockedFallback(false);
  fireEvent.click(header!);
  await act(async () => {});
  expect(save).not.toHaveBeenCalled();
  expect(reload).toHaveBeenCalledOnce();
});

it('a second click while the save is out does not save twice', async () => {
  save.mockImplementation(() => new Promise<boolean>(() => {}));
  const buttons = openBlockedFallback(true);
  fireEvent.click(buttons[0]!);
  await act(async () => {});
  fireEvent.click(buttons[1]!);
  await act(async () => {});
  expect(save).toHaveBeenCalledOnce();
  expect(reload).not.toHaveBeenCalled();
});
