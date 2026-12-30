// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query';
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

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  pause: vi.fn(),
  resume: vi.fn(),
}));
vi.mock('@tuturuuu/internal-api/infrastructure', () => ({
  PLATFORM_JOB_FAILURE_STOP: 'failure-budget-exhausted',
  PLATFORM_JOB_PAUSE: 'relay-paused',
  PLATFORM_JOBS_ON_HOLD: ['job-on-hold'],
  listPlatformJobs: mocks.list,
  pausePlatformJob: mocks.pause,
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
async function openResume() {
  fireEvent.click(
    await screen.findByRole('button', { name: 'Resume job-stopped' })
  );
  await screen.findByRole('dialog');
  expect(mocks.resume).not.toHaveBeenCalled();
}
async function sendResume() {
  const dialog = await screen.findByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Resume' }));
}
async function confirmResume() {
  await openResume();
  await sendResume();
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.list.mockResolvedValue([job('job-ok'), stopped]);
  mocks.resume.mockResolvedValue({ id: 'job-stopped', result: 'resumed' });
  mocks.pause.mockResolvedValue({ id: 'job-ok', result: 'paused' });
});

it('offers each job only the change that is possible, stopped jobs first', async () => {
  mocks.list.mockResolvedValue([
    job('job-ok'),
    job('job-off', { ...stopped.state }, false),
    job('job-held', { stopReason: 'operator', stopped: true }),
    job('job-paused', { stopReason: 'relay-paused', stopped: true }),
    job('job-failing', { consecutiveFailures: 2, lastOutcome: 'unknown' }),
    job('tasks-recurrence-generation'),
    job('job-resumed', { lastOutcome: 'failed' }),
    stopped,
  ]);
  mount();
  const rows = await screen.findAllByRole('listitem');
  expect(rows.map((row) => row.querySelector('p')?.textContent)).toEqual([
    'job-stopped',
    'job-failing',
    'job-held',
    'job-paused',
    'job-ok',
    'tasks-recurrence-generation',
    'job-resumed',
    'job-off',
  ]);
  expect(
    screen
      .getAllByRole('button', { name: /^(Pause|Resume)/ })
      .map((button) => button.getAttribute('aria-label'))
  ).toEqual([
    'Resume job-stopped',
    'Pause job-failing',
    'Resume job-paused',
    'Pause job-ok',
    'Pause tasks-recurrence-generation',
    'Pause job-resumed',
  ]);
  expect(rows[1]).toHaveTextContent('2 failed runs in a row');
  expect(rows[6]).toHaveTextContent('Waiting for its next run');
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
  ['en', 'Resume', 'until the Calendar update has been checked'],
  ['vi', 'Chạy lại', 'bản cập nhật Lịch được kiểm tra xong'],
] as const)('shows a job on hold in %s', async (locale, name, text) => {
  mocks.list.mockResolvedValue([{ ...stopped, id: 'job-on-hold' }]);
  mount(locale);
  const button = await screen.findByRole('button', {
    name: `${name} job-on-hold`,
  });
  expect(button).toBeDisabled();
  expect(button).toHaveAccessibleDescription(expect.stringContaining(text));
  fireEvent.click(button);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(mocks.resume).not.toHaveBeenCalled();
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
  [new InternalApiError('Unauthorized', 401), 'Your sign-in has ended'],
  [new InternalApiError('forbidden', 403), 'Your account cannot change jobs'],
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

it('pauses a running job once, after the confirmation', async () => {
  mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Pause job-ok' }));
  const dialog = await screen.findByRole('dialog');
  expect(dialog).toHaveTextContent('does not run again until someone resumes');
  expect(mocks.pause).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Pause' }));
  expect(await screen.findByRole('status')).toHaveTextContent(
    'job-ok was paused'
  );
  expect(mocks.pause.mock.calls).toEqual([['job-ok']]);
  expect(mocks.resume).not.toHaveBeenCalled();
  await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(2));
});

it('says why one job cannot be paused', async () => {
  mocks.list.mockResolvedValue([job('tasks-recurrence-generation')]);
  mount();
  const button = await screen.findByRole('button', {
    name: 'Pause tasks-recurrence-generation',
  });
  expect(button).toBeDisabled();
  expect(button).toHaveAccessibleDescription(
    expect.stringContaining('also needs a step in the database')
  );
  fireEvent.click(button);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

it('asks again for the pause, not a resume, after a fresh code', async () => {
  mocks.pause.mockRejectedValueOnce(new InternalApiError('mfa_required', 401));
  mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Pause job-ok' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Pause' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Code accepted' }));
  const dialog = await screen.findByRole('dialog');
  expect(dialog).toHaveTextContent('Pause this job?');
  expect(mocks.pause).toHaveBeenCalledTimes(1);
  expect(mocks.resume).not.toHaveBeenCalled();
});

it('says that a paused job is paused before it resumes', async () => {
  mocks.list.mockResolvedValue([
    { ...stopped, state: { ...stopped.state, stopReason: 'relay-paused' } },
  ]);
  mount();
  fireEvent.click(
    await screen.findByRole('button', { name: 'Resume job-stopped' })
  );
  const dialog = await screen.findByRole('dialog');
  expect(dialog).toHaveTextContent('job-stopped is paused');
  expect(dialog).not.toHaveTextContent('several failed runs');
});

it('fails at once without a connection and sends nothing later', async () => {
  mocks.resume.mockRejectedValue(new TypeError('network'));
  mount();
  await openResume();
  onlineManager.setOnline(false);
  try {
    await sendResume();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'We could not confirm'
    );
    expect(mocks.resume).toHaveBeenCalledTimes(1);
    // The list waits for the connection: the old rows offer no change.
    for (const name of ['Pause job-ok', 'Resume job-stopped'])
      expect(screen.getByRole('button', { name })).toBeDisabled();
  } finally {
    onlineManager.setOnline(true);
  }
  await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(2));
  expect(mocks.resume).toHaveBeenCalledTimes(1);
});

it.each([
  [60_000, true],
  [-60_000, false],
])('says if a paused job is still under way (%d ms left)', async (ms, live) => {
  const state = { ...stopped.state, stopReason: 'relay-paused' };
  mocks.list.mockResolvedValue([
    { ...stopped, state: { ...state, leaseUntil: Date.now() + ms } },
  ]);
  mount();
  await screen.findByText('Paused');
  expect(screen.queryAllByText(/last run is still under way/)).toHaveLength(
    live ? 1 : 0
  );
});

it('offers no change while the list could not be read again', async () => {
  mocks.list
    .mockResolvedValueOnce([stopped])
    .mockRejectedValue(new InternalApiError('rate_limited', 429));
  mount();
  await confirmResume();
  // The answer shows although the list could not be read.
  expect(await screen.findByRole('status')).toHaveTextContent('was resumed');
  expect(await screen.findByRole('alert')).toBeInTheDocument();
  expect(
    screen.getByRole('button', { name: 'Resume job-stopped' })
  ).toBeDisabled();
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
