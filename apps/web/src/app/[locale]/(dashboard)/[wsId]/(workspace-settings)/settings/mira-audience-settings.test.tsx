// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  update: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}));
vi.mock('@tuturuuu/internal-api/client', () => ({
  InternalApiError: class extends Error {
    constructor(
      message: string,
      readonly status: number
    ) {
      super(message);
    }
  },
}));
vi.mock('@tuturuuu/internal-api/workspace-configs', () => ({
  getMiraAudienceAttestation: mocks.get,
  updateMiraAudienceAttestation: mocks.update,
}));
vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { success: mocks.success, error: mocks.error },
}));
vi.mock('next-intl', () => ({
  useTranslations: () =>
    Object.assign((key: string) => key, { rich: (key: string) => key }),
  useFormatter: () => ({ dateTime: () => 'synthetic-date' }),
}));

import { InternalApiError } from '@tuturuuu/internal-api/client';
import { MiraAudienceSettings } from '@tuturuuu/ui/custom/mira-audience-settings';

const WS = '00000000-0000-4000-8000-000000000011';
const off = { attested: false, attestedAt: null, attestedByCurrentUser: false };
const on = {
  attested: true,
  attestedAt: '2026-11-20T00:00:00Z',
  attestedByCurrentUser: true,
};

function view() {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({
          defaultOptions: {
            queries: { retry: false },
            mutations: { retry: false },
          },
        })
      }
    >
      <MiraAudienceSettings wsId={WS} />
    </QueryClientProvider>
  );
}

beforeEach(() => vi.resetAllMocks());
afterEach(() => document.body.replaceChildren());

it('asks for confirmation before attesting and saves only on confirm', async () => {
  mocks.get.mockResolvedValue(off);
  mocks.update.mockResolvedValue(on);
  view();
  const toggle = await screen.findByRole('switch');
  await waitFor(() => expect(toggle).not.toBeDisabled());
  fireEvent.click(toggle);
  expect(mocks.update).not.toHaveBeenCalled();
  fireEvent.click(
    await screen.findByRole('button', { name: 'mira_audience_confirm' })
  );
  await waitFor(() =>
    expect(mocks.update).toHaveBeenCalledWith(WS, true, undefined, {
      confirmedByCaller: true,
    })
  );
  await screen.findByText('mira_audience_attested_at');
  expect(mocks.success).toHaveBeenCalled();
});

it('withdraws immediately and shows a retry when loading fails', async () => {
  mocks.get.mockResolvedValue(on);
  mocks.update.mockResolvedValue(off);
  view();
  const toggle = await screen.findByRole('switch');
  await waitFor(() => expect(toggle).toBeChecked());
  fireEvent.click(toggle);
  await waitFor(() =>
    expect(mocks.update).toHaveBeenCalledWith(WS, false, undefined, {
      confirmedByCaller: false,
    })
  );
  expect(screen.queryByRole('alertdialog')).toBeNull();

  document.body.replaceChildren();
  mocks.get.mockRejectedValue(new Error('synthetic'));
  view();
  await screen.findByText('mira_audience_load_failed');
  expect(screen.getByRole('button', { name: 'retry' })).toBeTruthy();
});

it('shows a non-owner settings manager a read-only switch with the reason', async () => {
  mocks.get.mockResolvedValue({ ...off, canEdit: false });
  view();
  await screen.findByText('mira_audience_owner_only');
  await waitFor(() => expect(screen.getByRole('switch')).toBeDisabled());
  expect(mocks.update).not.toHaveBeenCalled();
});

it('explains an owner-only refusal instead of a generic save failure', async () => {
  mocks.get.mockResolvedValueOnce(off);
  mocks.get.mockResolvedValue({ ...off, canEdit: false });
  mocks.update.mockRejectedValue(new InternalApiError('Forbidden', 403));
  view();
  const toggle = await screen.findByRole('switch');
  await waitFor(() => expect(toggle).not.toBeDisabled());
  fireEvent.click(toggle);
  fireEvent.click(
    await screen.findByRole('button', { name: 'mira_audience_confirm' })
  );
  await waitFor(() =>
    expect(mocks.error).toHaveBeenCalledWith('mira_audience_owner_only')
  );
  expect(mocks.error).not.toHaveBeenCalledWith(
    'mira_audience_failed',
    expect.anything()
  );
  await waitFor(() => expect(screen.getByRole('switch')).toBeDisabled());
});

it('reports what failed with a retry that repeats the save', async () => {
  mocks.get.mockResolvedValue(on);
  mocks.update.mockRejectedValueOnce(new InternalApiError('Server', 500));
  mocks.update.mockResolvedValueOnce(off);
  view();
  const toggle = await screen.findByRole('switch');
  await waitFor(() => expect(toggle).toBeChecked());
  fireEvent.click(toggle);
  await waitFor(() =>
    expect(mocks.error).toHaveBeenCalledWith('mira_audience_failed', {
      description: 'mira_audience_failed_description',
      action: { label: 'retry', onClick: expect.any(Function) },
    })
  );
  mocks.error.mock.calls[0]![1].action.onClick();
  await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(2));
  expect(mocks.update).toHaveBeenLastCalledWith(WS, false, undefined, {
    confirmedByCaller: false,
  });
  await waitFor(() => expect(mocks.success).toHaveBeenCalled());
});
