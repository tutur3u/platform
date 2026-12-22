import { beforeEach, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  granted: true,
  signedIn: true,
  job: true,
  reads: [] as [string, string, unknown][],
  runColumns: [] as string[],
}));

vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: async () =>
    state.signedIn
      ? { wsId: 'resolved-ws', withoutPermission: () => !state.granted }
      : null,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createClient: async () => {
    throw new Error('scheduled jobs must not be read as the member');
  },
  createAdminClient: async () => ({
    from: (table: string) => {
      const query = {
        select: (columns: string, options?: { head?: boolean }) => {
          if (table === 'workspace_cron_executions' && !options?.head)
            state.runColumns.push(columns);
          return query;
        },
        order: () => query,
        range: () => query,
        limit: () => query,
        eq: (column: string, value: unknown) => {
          state.reads.push([table, column, value]);
          return query;
        },
        single: async () => ({ data: state.job ? { id: 'job-1' } : null }),
        get count() {
          return 7;
        },
        get data() {
          return [];
        },
        get error() {
          return null;
        },
      };
      return query;
    },
  }),
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('not found');
  },
}));
vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => key,
}));
vi.mock('next/link', () => ({ default: () => null }));
vi.mock('@/components/cards/StatisticCard', () => ({ default: () => null }));
vi.mock('@/components/custom-data-table', () => ({
  CustomDataTable: () => null,
}));
vi.mock('./executions/columns', () => ({ getColumns: () => [] }));

import ExecutionStatistics from './executions';
import ExecutionsPage from './executions/page';
import JobStatistics from './jobs';
import JobPage from './jobs/[jobId]/page';

const searchParams = Promise.resolve({});
const statistics = [
  () => JobStatistics({ wsId: 'ws' }),
  () => ExecutionStatistics({ wsId: 'ws' }),
];
const jobPage = () =>
  JobPage({
    params: Promise.resolve({
      datasetId: '',
      jobId: 'job-1',
      locale: 'en',
      wsId: 'ws',
    }),
    searchParams,
  });
const pages = [
  () =>
    ExecutionsPage({
      params: Promise.resolve({ locale: 'en', wsId: 'ws' }),
      searchParams,
    }),
  jobPage,
];

beforeEach(() => {
  state.granted = true;
  state.signedIn = true;
  state.job = true;
  state.reads = [];
  state.runColumns = [];
});

it.each([
  ['without ai_lab', { granted: false }],
  ['for someone outside the workspace', { signedIn: false }],
])('reads no scheduled job %s', async (_name, change) => {
  Object.assign(state, change);
  for (const part of statistics) expect(await part()).toBeNull();
  for (const page of pages) await expect(page()).rejects.toThrow('not found');
  expect(state.reads).toEqual([]);
});

it('reads the jobs and runs of this workspace only', async () => {
  for (const part of statistics) expect((await part())?.props.value).toBe(7);
  for (const page of pages) await page();
  expect(state.reads).toEqual([
    ['workspace_cron_jobs', 'ws_id', 'resolved-ws'],
    ['workspace_cron_executions', 'workspace_cron_jobs.ws_id', 'resolved-ws'],
    ['workspace_cron_executions', 'workspace_cron_jobs.ws_id', 'resolved-ws'],
    ['workspace_cron_jobs', 'id', 'job-1'],
    ['workspace_cron_jobs', 'ws_id', 'resolved-ws'],
    ['workspace_cron_executions', 'job_id', 'job-1'],
  ]);
});

it('reads no runs for a job of another workspace', async () => {
  state.job = false;
  await expect(jobPage()).rejects.toThrow('not found');
  expect(state.reads.map(([table]) => table)).not.toContain(
    'workspace_cron_executions'
  );
});

it('sends the shown columns of a run and nothing else', async () => {
  for (const page of pages) await page();
  const shown =
    'id, job_id, status, start_time, end_time, http_status, duration_ms, created_at';
  expect(state.runColumns).toEqual([
    `${shown}, workspace_cron_jobs!inner(name)`,
    shown,
  ]);
});
