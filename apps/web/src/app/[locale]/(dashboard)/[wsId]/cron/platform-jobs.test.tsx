// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { InternalApiError } from '@tuturuuu/internal-api/client';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, expect, it, vi } from 'vitest';
import en from '../../../../../../messages/en.json';
import viMessages from '../../../../../../messages/vi.json';
import { PlatformJobs } from './platform-jobs';

const mocks = vi.hoisted(() => ({ list: vi.fn(), resume: vi.fn() }));
vi.mock('@tuturuuu/internal-api/infrastructure', () => ({
  PLATFORM_JOB_FAILURE_STOP: 'failure-budget-exhausted',
  listPlatformJobs: mocks.list,
  resumePlatformJob: mocks.resume,
}));
vi.mock('@/app/[locale]/(auth)/sso/consent/reauthenticate', () => ({
  Reauthenticate: ({ onVerified }: { onVerified?: () => void }) => (
    <button onClick={onVerified} type="button">
      Code accepted
    </button>
  ),
}));

const job = (id: string, state: object = {}, enabled = true) => ({
  cron: '*/15 * * * *',
  enabled,
  id,
  overlap: 'claim-fenced',
  state: {
    consecutiveFailures: 0,
    generation: 1,
    lastCompletedAt: null,
    lastOutcome: 'ok',
    lastSlot: '2026-12-29T07:15:00.000Z',
    leaseUntil: 0,
    runs: 3,
    stopReason: null,
    stopped: false,
    ...state,
  },
});
const stopped = job('job-stopped', {
  consecutiveFailures: 5,
  lastOutcome: 'failed',
  stopReason: 'failure-budget-exhausted',
  stopped: true,
});

function mount(locale: 'en' | 'vi' = 'en') {
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider
        locale={locale}
        messages={locale === 'en' ? en : viMessages}
        timeZone="UTC"
      >
        <PlatformJobs />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}
async function confirmResume() {
  fireEvent.click(
    await screen.findByRole('button', { name: 'Resume job-stopped' })
  );
  const dialog = await screen.findByRole('dialog');
  expect(mocks.resume).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Resume' }));
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.list.mockResolvedValue([job('job-ok'), stopped]);
  mocks.resume.mockResolvedValue({ id: 'job-stopped', result: 'resumed' });
});

it('offers a resume only for an enabled job its failures stopped, listed first', async () => {
  mocks.list.mockResolvedValue([
    job('job-ok'),
    job('job-off', { ...stopped.state }, false),
    job('job-held', { stopReason: 'operator', stopped: true }),
    job('job-failing', { consecutiveFailures: 2, lastOutcome: 'unknown' }),
    job('job-resumed', { lastOutcome: 'failed' }),
    stopped,
  ]);
  mount();
  const rows = await screen.findAllByRole('listitem');
  expect(rows.map((row) => row.querySelector('p')?.textContent)).toEqual([
    'job-stopped',
    'job-failing',
    'job-held',
    'job-ok',
    'job-resumed',
    'job-off',
  ]);
  expect(
    screen
      .getAllByRole('button', { name: /^Resume/ })
      .map((button) => button.getAttribute('aria-label'))
  ).toEqual(['Resume job-stopped']);
  expect(rows[1]).toHaveTextContent('2 failed runs in a row');
  expect(rows[4]).toHaveTextContent('Waiting for its next run');
});

it('resumes once after the confirmation and reads the list again', async () => {
  mount();
  await confirmResume();
  expect(await screen.findByRole('status')).toHaveTextContent(
    'job-stopped was resumed'
  );
  expect(mocks.resume.mock.calls).toEqual([['job-stopped']]);
  await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

it.each([
  ['en', 'Resume', 'starts real calendar syncs for all workspaces'],
  ['vi', 'Chạy lại', 'cho tất cả không gian làm việc'],
] as const)('warns of real syncs in %s', async (locale, name, text) => {
  mocks.list.mockResolvedValue([{ ...stopped, id: 'calendar-provider-sync' }]);
  mount(locale);
  fireEvent.click(
    await screen.findByRole('button', {
      name: `${name} calendar-provider-sync`,
    })
  );
  expect(await screen.findByRole('dialog')).toHaveTextContent(text);
});

it('leaves the calendar warning out for every other job', async () => {
  mount();
  fireEvent.click(
    await screen.findByRole('button', { name: 'Resume job-stopped' })
  );
  expect(await screen.findByRole('dialog')).not.toHaveTextContent(
    'calendar syncs'
  );
});

it('changes nothing when the confirmation is cancelled', async () => {
  mount();
  fireEvent.click(
    await screen.findByRole('button', { name: 'Resume job-stopped' })
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
  await waitFor(() =>
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  );
  expect(mocks.resume).not.toHaveBeenCalled();
});

it('asks for a fresh code, then for the confirmation again', async () => {
  mocks.resume.mockRejectedValueOnce(new InternalApiError('mfa_required', 401));
  mount();
  await confirmResume();
  fireEvent.click(await screen.findByRole('button', { name: 'Code accepted' }));
  const dialog = await screen.findByRole('dialog');
  // The code alone resumes nothing.
  expect(mocks.resume).toHaveBeenCalledTimes(1);
  fireEvent.click(within(dialog).getByRole('button', { name: 'Resume' }));
  expect(await screen.findByRole('status')).toBeInTheDocument();
  expect(mocks.resume).toHaveBeenCalledTimes(2);
});

it.each([
  [new InternalApiError('forbidden', 403), 'Your account cannot resume jobs'],
  [new InternalApiError('failed', 409), 'Nothing was changed. The list'],
  [new InternalApiError('rate_limited', 429), 'Too many attempts'],
  [new InternalApiError('failed', 502), 'We could not confirm'],
  [new TypeError('network'), 'We could not confirm'],
])('explains %s and reads the list again', async (error, text) => {
  mocks.resume.mockRejectedValue(error);
  mount();
  await confirmResume();
  expect(await screen.findByRole('alert')).toHaveTextContent(text);
  await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(2));
  expect(mocks.resume).toHaveBeenCalledTimes(1);
});

it('asks for a code when the list itself needs one, and loads it afterwards', async () => {
  mocks.list.mockRejectedValueOnce(new InternalApiError('mfa_required', 401));
  mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Code accepted' }));
  expect(await screen.findByText('job-ok')).toBeInTheDocument();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

it('is complete in Vietnamese', async () => {
  mount('vi');
  fireEvent.click(
    await screen.findByRole('button', { name: 'Chạy lại job-stopped' })
  );
  expect(await screen.findByRole('dialog')).toHaveTextContent(
    'Chạy lại công việc này?'
  );
  expect(Object.keys(viMessages['ws-cron'].platform_jobs)).toEqual(
    Object.keys(en['ws-cron'].platform_jobs)
  );
});
