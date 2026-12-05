import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from '@testing-library/react';
import type { Task } from '@tuturuuu/types/primitives/Task';
import type { TaskList } from '@tuturuuu/types/primitives/TaskList';
import { CalendarPreferencesProvider } from '@tuturuuu/ui/hooks/use-calendar-preferences';
import { TooltipProvider } from '@tuturuuu/ui/tooltip';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { TaskDialogProvider } from '../../providers/task-dialog-provider';
import { ProgressiveLoaderProvider } from '../../shared/progressive-loader-context';
import { KanbanBoard } from './kanban';
import { TASK_CARD_OVERDUE_CHECKBOX_TONE_CLASSES } from './task-card/task-card-checkbox-style';

const locale = vi.hoisted(() => ({ value: 'vi' }));

vi.mock('next-intl', () => ({
  useLocale: () => locale.value,
  useTranslations: () =>
    Object.assign(
      (key: string, values?: { date?: string }) => {
        if (key === 'at') return locale.value === 'vi' ? 'lúc' : 'at';
        return values?.date ? `${key}: ${values.date}` : key;
      },
      {
        has: () => true,
        raw: (key: string) => key,
      }
    ),
}));

vi.mock('next/navigation', () => ({
  useParams: () => ({ wsId: 'ws-1' }),
  usePathname: () => '/ws-1/boards/board-1',
  useRouter: () => ({}),
  useSearchParams: () => new URLSearchParams(),
}));

const list: TaskList = {
  id: 'list-1',
  board_id: 'board-1',
  name: 'To Do',
  position: 0,
  status: 'not_started',
  color: 'GRAY',
  archived: false,
  deleted: false,
  created_at: '2026-01-01T00:00:00Z',
  creator_id: 'user-1',
};
const task: Task = {
  id: 'task-1',
  name: 'Scheduled task',
  list_id: list.id,
  display_number: 1,
  created_at: '2026-01-01T00:00:00Z',
  end_date: '2099-03-03T20:00:00Z',
};

function board() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  client.setQueryDefaults(['tasks', 'board-1'], {
    queryFn: async () => [task],
  });
  client.setQueryData(['tasks', 'board-1'], [task]);
  return (
    <QueryClientProvider client={client}>
      <CalendarPreferencesProvider value={{ timeFormat: '24h' }}>
        <TooltipProvider>
          <TaskDialogProvider>
            <ProgressiveLoaderProvider
              value={{
                pagination: {
                  [list.id]: {
                    page: 0,
                    hasMore: false,
                    totalCount: 1,
                    isLoading: false,
                    isInitialLoad: false,
                  },
                },
                loadListPage: async () => ({
                  tasks: [],
                  totalCount: 0,
                  hasMore: false,
                }),
                revalidateLoadedLists: async () => {},
              }}
            >
              <KanbanBoard
                workspace={{ id: 'ws-1', personal: false }}
                workspaceId="ws-1"
                boardId="board-1"
                tasks={[task]}
                lists={[list]}
                pagesCovered
                isLoading={false}
                isMultiSelectMode={false}
                setIsMultiSelectMode={() => {}}
              />
            </ProgressiveLoaderProvider>
          </TaskDialogProvider>
        </TooltipProvider>
      </CalendarPreferencesProvider>
    </QueryClientProvider>
  );
}

afterEach(() => {
  locale.value = 'vi';
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function hydrate(
  serverZone: string,
  clientZone: string,
  beforeHydration?: () => void
) {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
    Response.json({}, { status: 503 })
  );
  vi.stubEnv('TZ', serverZone);
  renderToString(board()); // A previous request advances any server counters.
  const container = document.createElement('div');
  container.innerHTML = renderToString(board());
  const serverCard = container.querySelector('[data-task-id="task-1"]');
  document.body.append(container);

  vi.stubEnv('TZ', clientZone);
  beforeHydration?.();
  const errors = vi.fn();
  let root!: ReturnType<typeof hydrateRoot>;
  await act(async () => {
    root = hydrateRoot(container, board(), { onRecoverableError: errors });
  });
  return {
    container,
    errors,
    serverCard,
    cleanup: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

it('hydrates a dated card across UTC and Vietnamese browser time without replacing it', async () => {
  const { container, errors, serverCard, cleanup } = await hydrate(
    'UTC',
    'Asia/Ho_Chi_Minh'
  );
  try {
    expect(new Date(task.end_date!).getHours()).toBe(3);
    const card = container.querySelector('[data-task-id="task-1"]');
    expect(serverCard).not.toBeNull();
    expect(card?.textContent).toContain('03:00');
    expect(errors).not.toHaveBeenCalled();
    expect(card).toBe(serverCard);
  } finally {
    cleanup();
  }
});

it('preserves drag instructions when server and client ID counters differ', async () => {
  const { container, cleanup } = await hydrate('UTC', 'UTC');
  try {
    const handles = container.querySelectorAll(
      '[aria-describedby][aria-roledescription]'
    );
    expect(handles.length).toBeGreaterThan(0);
    for (const handle of handles) {
      expect(
        document.getElementById(handle.getAttribute('aria-describedby')!)
      ).not.toBeNull();
    }
  } finally {
    cleanup();
  }
});

it.each(['en', 'vi'])(
  'hydrates a task crossing its due time in %s without React warnings',
  async (language) => {
    locale.value = language;
    const due = new Date(task.end_date!).getTime();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(due - 1);
    const warnings = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { container, errors, serverCard, cleanup } = await hydrate(
      'UTC',
      'Asia/Ho_Chi_Minh',
      () => vi.setSystemTime(due + 1)
    );
    try {
      expect(warnings).not.toHaveBeenCalled();
      expect(errors).not.toHaveBeenCalled();
      const card = container.querySelector('[data-task-id="task-1"]');
      expect(card).toBe(serverCard);
      const checkbox = card?.querySelector('[role="checkbox"]');
      expect(checkbox?.className).toContain(
        TASK_CARD_OVERDUE_CHECKBOX_TONE_CLASSES.split(' ')[0]
      );
    } finally {
      cleanup();
    }
  }
);
