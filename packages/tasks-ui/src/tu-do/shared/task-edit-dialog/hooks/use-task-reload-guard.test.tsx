import { act, fireEvent, render, screen } from '@testing-library/react';
import type { JSONContent } from '@tiptap/react';
import { resetRealtimeVerificationAvailability } from '@tuturuuu/ui/custom/realtime-verification';
import { MAX_TASK_DESCRIPTION_LENGTH } from '@tuturuuu/utils/constants';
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

function Dialog({
  taskId = 'task-1',
  isOpen = true,
}: {
  taskId?: string;
  isOpen?: boolean;
}) {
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
  const { persistTaskDescriptionOnClose, hasUnsavedDescriptionChanges } =
    useTaskDescriptionClose({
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
    hasUnsavedDescription: hasUnsavedDescriptionChanges,
    taskId,
    active: isOpen,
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
  view = render(<Dialog />);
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

let view: ReturnType<typeof render>;
/** Each save stays out until the test verifies it. */
function holdSaves() {
  const verify: ((persisted: boolean) => void)[] = [];
  save.mockImplementation(
    () =>
      new Promise<boolean>((resolve) => {
        verify.push(resolve);
      })
  );
  return verify;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv('NEXT_PUBLIC_TURNSTILE_SITE_KEY', '');
  save.mockReset();
  reload.mockReset();
  flush.mockReset();
  flush.mockImplementation(() => doc('unsaved'));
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
  // A rejected save is not retried in the background: the user decides.
  expect(save).toHaveBeenCalledOnce();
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

it('saves an edit made while the first save was out and reloads once both are verified', async () => {
  const verify = holdSaves();
  const [header] = openBlockedFallback(true);
  fireEvent.click(header!);
  await act(async () => {});
  expect(save.mock.calls[0]![0].getContent()).toEqual(doc('unsaved'));
  flush.mockImplementation(() => doc('newer edit'));
  await act(async () => verify[0]!(true));
  expect(reload).not.toHaveBeenCalled();
  expect(save).toHaveBeenCalledTimes(2);
  expect(save.mock.calls[1]![0].getContent()).toEqual(doc('newer edit'));
  await act(async () => verify[1]!(true));
  expect(reload).toHaveBeenCalledOnce();
});

it('asks instead of reloading while edits keep arriving through every save', async () => {
  save.mockResolvedValue(true);
  let revision = 0;
  flush.mockImplementation(() => doc(`edit ${revision++}`));
  const [header] = openBlockedFallback(true);
  fireEvent.click(header!);
  await act(async () => {});
  expect(reload).not.toHaveBeenCalled();
  expect(save.mock.calls.length).toBeGreaterThan(1);
  expect(save.mock.calls.length).toBeLessThanOrEqual(3);
  expect(screen.getByTestId('confirm').textContent).toBe('true');
});

it('asks when an edit made during the save no longer fits', async () => {
  const verify = holdSaves();
  const [header] = openBlockedFallback(true);
  fireEvent.click(header!);
  await act(async () => {});
  flush.mockImplementation(() =>
    doc('x'.repeat(MAX_TASK_DESCRIPTION_LENGTH + 1))
  );
  await act(async () => verify[0]!(true));
  expect(save).toHaveBeenCalledOnce();
  expect(reload).not.toHaveBeenCalled();
  expect(screen.getByTestId('confirm').textContent).toBe('true');
});

it('does not navigate when the dialog unmounts while Reload is saving', async () => {
  const verify = holdSaves();
  const [header] = openBlockedFallback(true);
  fireEvent.click(header!);
  await act(async () => {});
  view.unmount();
  await act(async () => verify[0]!(true));
  expect(reload).not.toHaveBeenCalled();
});

it.each([
  ['the dialog closes', true, { isOpen: false }],
  ['the dialog closes', false, { isOpen: false }],
  ['another task opens', true, { taskId: 'task-2' }],
  ['another task opens', false, { taskId: 'task-2' }],
])(
  'ignores a pending Reload when %s (save verified: %s)',
  async (_change, persisted, props) => {
    const verify = holdSaves();
    const buttons = openBlockedFallback(true);
    fireEvent.click(buttons[0]!);
    fireEvent.click(buttons[1]!);
    await act(async () => {});
    expect(save).toHaveBeenCalledOnce();
    view.rerender(<Dialog {...props} />);
    await act(async () => verify[0]!(persisted));
    expect(reload).not.toHaveBeenCalled();
    expect(screen.getByTestId('confirm').textContent).toBe('false');
    // The newer opening's own Reload is not held by the stale one.
    view.rerender(<Dialog />);
    act(() => {
      vi.advanceTimersByTime(2_500);
    });
    editedRef.current = true;
    flush.mockImplementation(() => doc('reopened edit'));
    fireEvent.click(screen.getAllByRole('button', { name: /reload_page/ })[0]!);
    await act(async () => {});
    expect(save).toHaveBeenCalledTimes(2);
    await act(async () => verify[1]!(true));
    expect(reload).toHaveBeenCalledOnce();
  }
);

it.each([
  ['the dialog closes', { isOpen: false }],
  ['another task opens', { taskId: 'task-2' }],
])(
  'closes an open Reload confirmation when %s, so the next opening shows none',
  async (_change, props) => {
    save.mockResolvedValue(false);
    const [header] = openBlockedFallback(true);
    fireEvent.click(header!);
    await act(async () => {});
    expect(screen.getByTestId('confirm').textContent).toBe('true');
    view.rerender(<Dialog {...props} />);
    expect(screen.getByTestId('confirm').textContent).toBe('false');
    view.rerender(<Dialog />);
    expect(screen.getByTestId('confirm').textContent).toBe('false');
    expect(reload).not.toHaveBeenCalled();
  }
);
