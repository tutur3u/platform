import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import { CustomWhiteboard } from './custom-whiteboard';

vi.mock('@/hooks/use-whiteboard-collaboration', () => ({
  useWorkspaceWhiteboardCollaboration: () => ({ realtimeEnabled: false }),
}));
vi.mock(
  '@tuturuuu/tasks-ui/tu-do/providers/workspace-presence-provider',
  () => ({ useOptionalWorkspacePresenceContext: () => null })
);
// The link to the list reads the router of the page, which a board alone lacks.
vi.mock('@tanstack/react-router', async (original) => ({
  ...(await original<typeof import('@tanstack/react-router')>()),
  useRouter: () => ({ navigate: vi.fn(), options: {} }),
}));
vi.mock('next-themes', () => ({
  useTheme: () => ({ resolvedTheme: 'light' }),
}));
vi.mock('@tuturuuu/tasks-ui/tu-do/shared/user-presence-avatars', () => ({
  PresenceAvatarList: () => null,
}));
vi.mock('./whiteboard-sync-indicator', () => ({
  WhiteboardSyncIndicator: () => null,
}));

vi.mock(
  '../../../../../packages/whiteboard/src/react/excalidraw-canvas',
  async () => {
    const { useRef } = await import('react');
    return {
      default: (props: Record<string, any>) => {
        const scene = useRef<
          { id: string; version: number; versionNonce: number }[]
        >([]);
        props.excalidrawAPI({
          getSceneElements: () => scene.current,
          getSceneElementsIncludingDeleted: () => scene.current,
          getAppState: () => ({}),
          getFiles: () => ({}),
          updateScene: () => {},
        });
        return (
          <button
            type="button"
            onClick={() => {
              scene.current = [{ id: 'stroke', version: 1, versionNonce: 1 }];
              props.onChange(scene.current, {
                scrollX: 0,
                scrollY: 0,
                zoom: { value: 1 },
              });
            }}
          >
            Draw
          </button>
        );
      },
    };
  }
);
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
async function openBoard(initialRevision: string, locale = 'en') {
  const messages = (await import(`../../../messages/${locale}.json`)).default;
  const cache = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const mounted = render(
    <NextIntlClientProvider locale={locale} messages={messages} timeZone="UTC">
      <QueryClientProvider client={cache}>
        <CustomWhiteboard
          wsId="workspace"
          boardId="board"
          boardName="Draft"
          initialRevision={initialRevision}
        />
      </QueryClientProvider>
    </NextIntlClientProvider>
  );
  return { mounted, cache };
}
it('saves a stroke after a header rename with the revision returned by the workspace API', async () => {
  const original = '2026-01-01T00:00:00.000Z',
    renamed = '2026-01-01T00:00:00.001Z',
    saved = '2026-01-01T00:00:00.002Z';
  const patches: Record<string, unknown>[] = [];
  let revision = original;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'PATCH') {
        const patch = JSON.parse(String(init.body));
        patches.push(patch);
        if (patch.expected_updated_at !== revision)
          return Response.json({ error: 'Conflict' }, { status: 409 });
        revision = patch.title ? renamed : saved;
      }
      return Response.json({
        whiteboard: {
          id: 'board',
          title: 'Planning',
          updated_at: revision,
          snapshot: { elements: [] },
        },
      });
    })
  );
  const { mounted, cache } = await openBoard(original);
  try {
    await screen.findByRole('button', { name: 'Draw' });
    vi.useFakeTimers();
    fireEvent.click(screen.getByRole('button', { name: 'Draft' }));
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: 'Planning' } });
    await act(async () => fireEvent.blur(input));
    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'Draw' }))
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
    expect(patches).toEqual([
      expect.objectContaining({
        title: 'Planning',
        expected_updated_at: original,
      }),
      expect.objectContaining({
        snapshot: expect.objectContaining({
          elements: [expect.objectContaining({ id: 'stroke' })],
        }),
        expected_updated_at: renamed,
      }),
    ]);
    expect(revision).toBe(saved);
  } finally {
    mounted.unmount();
    cache.clear();
  }
});

it.each([
  {
    locale: 'en',
    label: 'Reload',
    status: 428,
    notice:
      'Copy or export your changes, then reload this board before saving.',
  },
  {
    locale: 'vi',
    label: 'Tải lại',
    status: 428,
    notice:
      'Hãy sao chép hoặc xuất các thay đổi, sau đó tải lại bảng trước khi lưu.',
  },
  {
    locale: 'en',
    label: 'Reload',
    status: 409,
    notice:
      'Another editor saved this board. Saving is paused. Copy or export your changes before reloading.',
  },
  {
    locale: 'vi',
    label: 'Tải lại',
    status: 409,
    notice:
      'Một người khác đã lưu bảng này. Việc lưu đã tạm dừng. Hãy sao chép hoặc xuất các thay đổi của bạn trước khi tải lại.',
  },
])(
  'shows the reload instruction for a $status in $locale',
  async ({ locale, label, status, notice }) => {
    const first = '2026-01-01T00:00:00.000Z',
      second = '2026-01-01T00:00:00.001Z';
    const patches: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        if (init?.method === 'PATCH') {
          patches.push(JSON.parse(String(init.body)).expected_updated_at);
          return Response.json({ error: 'Reload required' }, { status });
        }
        return Response.json({
          whiteboard: {
            updated_at: patches.length ? second : first,
            snapshot: { elements: [] },
          },
        });
      })
    );
    const { mounted, cache } = await openBoard(first, locale);
    try {
      await screen.findByRole('button', { name: 'Draw' });
      vi.useFakeTimers();
      fireEvent.click(screen.getByRole('button', { name: 'Draw' }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3000);
      });
      expect(screen.getByRole('alert').textContent).toContain(notice);
      expect(screen.getByRole('button', { name: label })).toBeTruthy();
      expect(patches).toEqual(status === 428 ? [first] : [first, second]);
    } finally {
      mounted.unmount();
      cache.clear();
    }
  }
);
