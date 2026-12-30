// @vitest-environment node
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createRequestHandler,
  getSsrStatus,
} from '@tanstack/react-router/ssr/server';
import { withBridgeRequest } from '@tuturuuu/start-bridge/request-context';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import type { ReactNode } from 'react';
import { renderToReadableStream } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import {
  actorId,
  colleagueAccountId,
  internalCalendarFixture,
} from '../test/internal-calendar-fixture';
import { getRouter } from '../router';
import { loadPageModel } from './page-model.server';
import { PageView } from './page-view';

let db = internalCalendarFixture();
const { invitation } = vi.hoisted(() => ({ invitation: vi.fn() }));
vi.mock('@tanstack/react-start/server-only', () => ({}));
vi.mock('@tuturuuu/satellite/auth', () => ({
  getSatelliteAppSessionUser: async () => ({ id: actorId }),
}));
vi.mock('@tuturuuu/satellite/workspace-invitation', () => ({
  getPendingWorkspaceInvitation: invitation,
}));
vi.mock('./shell-profile.server', () => ({
  readShellProfile: async () => ({ id: actorId }),
}));
vi.mock('#secret-env', () => ({
  checkSecretEnvVariables: () => ({
    url: 'https://fixture.invalid',
    key: 'test-only',
  }),
}));
vi.mock('@tuturuuu/supabase/next/server', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('@tuturuuu/supabase/next/server')>();
  return {
    createAdminClient: () =>
      original.createAdminClient({ noCookie: true, fetch: db.fetch }),
  };
});
vi.mock('./public-page-model.server', () => ({}));
vi.mock('./root-page-model.server', () => ({}));
vi.mock('./workspace-entry.server', () => ({}));
vi.mock('./board-snapshot.server', () => ({}));
vi.mock(
  '@tuturuuu/tasks-ui/tu-do/boards/boardId/task-board-page-model',
  () => ({})
);
vi.mock('@tuturuuu/tasks-ui/tu-do/cycles/task-cycles-page-model', () => ({}));
vi.mock('./workspace-view', () => ({
  WorkspaceView: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('@tuturuuu/tasks-ui/tu-do/shared/board-client', () => ({}));
vi.mock('@tuturuuu/tasks-ui/tu-do/shared/task-dialog-wrapper', () => ({}));
vi.mock('@tuturuuu/satellite/verify-token-page', () => ({}));
vi.mock('@tuturuuu/satellite/workspace-invitation/card', () => ({}));
vi.mock('../components/tasks-board-empty', () => ({}));
vi.mock('./app-providers', () => ({ AppProviders: () => null }));
vi.mock('./app-base', () => ({}));
vi.mock('./router-shell', () => ({
  Document: () => null,
  TasksError: () => null,
  TasksNotFound: () => null,
}));
vi.mock('./page-loader', () => ({
  loadTasksLocale: async () => 'en',
  loadTasksPage: ({ data }: { data: { path: string } }) =>
    loadPageModel(data.path),
}));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({}),
  usePathname: () => '/internal/calendar',
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ wsId: 'internal' }),
}));
vi.mock('next-intl', () => ({
  useLocale: () => 'en',
  useTranslations: () => (key: string) => key,
}));

beforeEach(() => {
  db = internalCalendarFixture();
  invitation.mockReset().mockResolvedValue(null);
});

/** `null` expects tasks that could not be loaded. */
async function openCalendar(
  expectedTasks: number | null = 1,
  expectedConnections = 1
) {
  const request = new Request(
    'https://fixture.invalid/tasks/internal/calendar'
  );
  return withBridgeRequest({ request, appBase: '/tasks' }, () =>
    createRequestHandler({ createRouter: getRouter, request })(
      async ({ router }) => {
        const status = getSsrStatus(router);
        const data = router.state.matches.at(-1)?.loaderData;
        if (status !== 200 || !data || !('model' in data))
          return new Response(null, { status });
        const model = data.model;
        if (
          model.page.kind !== 'workspace' ||
          model.page.page.kind !== 'calendar'
        )
          throw new Error('Expected a workspace calendar');
        expect(model.page.shell.slug).toBe('internal');
        expect(model.page.page.workspace.id).toBe(ROOT_WORKSPACE_ID);
        expect(model.page.page.smartSchedulingTasks?.length ?? null).toBe(
          expectedTasks
        );
        expect(model.page.page.calendarConnections).toHaveLength(
          expectedConnections
        );
        // Nobody gets the account behind a colleague's connection.
        expect(
          JSON.stringify(model.page.page.calendarConnections)
        ).not.toContain(colleagueAccountId);
        const errors: unknown[] = [];
        const stream = await renderToReadableStream(
          <QueryClientProvider client={new QueryClient()}>
            <PageView model={model} snapshotAt={0} />
          </QueryClientProvider>,
          {
            onError: (e) => {
              errors.push(e);
            },
          }
        );
        await stream.allReady;
        expect(errors).toEqual([]);
        return new Response(stream);
      }
    )
  );
}

it('renders the internal calendar with a full page of assigned tasks and connections', async () => {
  db = internalCalendarFixture({ rows: 1000 });
  const response = await openCalendar(1000, 1000);
  expect(response.status).toBe(200);
  expect(await response.text()).toContain('calendar-first-paint-skeleton');
  expect(db.taskReads).toBe(1);
  expect(invitation).not.toHaveBeenCalled();
});

it('keeps the admitted internal calendar available when the scheduling access query fails', async () => {
  db = internalCalendarFixture({ accessReadFails: true });
  const response = await openCalendar(null);
  expect(response.status).toBe(200);
  expect(await response.text()).toContain('calendar-first-paint-skeleton');
  expect(db.taskReads).toBe(0);
});

it('admits an internal member beyond the first PostgREST page without consulting invitations', async () => {
  db = internalCalendarFixture({ precedingMembers: 1000, creator: false });
  invitation.mockRejectedValue(new Error('Invitation service unavailable'));
  const response = await openCalendar();
  expect(response.status).toBe(200);
  expect(invitation).not.toHaveBeenCalled();
  expect(await response.text()).toContain('calendar-first-paint-skeleton');
  expect(db.taskReads).toBe(1);
});

it.each([10, 1000])(
  'redirects a root outsider with no invitation (307) in a workspace of %i members',
  async (precedingMembers) => {
    db = internalCalendarFixture({
      member: false,
      creator: false,
      precedingMembers,
    });
    const response = await openCalendar();
    expect(response.status).toBe(307);
    expect(invitation).toHaveBeenCalledOnce();
    expect(db.taskReads).toBe(0);
  }
);

it('returns not found for a root member without calendar permission', async () => {
  db = internalCalendarFixture({ creator: false, allowCalendar: false });
  const response = await openCalendar();
  expect(response.status).toBe(404);
  expect(invitation).not.toHaveBeenCalled();
  expect(db.taskReads).toBe(0);
});
