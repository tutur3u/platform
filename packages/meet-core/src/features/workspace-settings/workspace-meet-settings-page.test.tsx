// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  read: vi.fn(),
  update: vi.fn(),
  Error: class InternalApiError extends Error {
    constructor(
      message: string,
      public status: number
    ) {
      super(message);
    }
  },
}));
vi.mock('@tuturuuu/internal-api', () => ({
  getWorkspaceMeetSettings: mocks.read,
  updateWorkspaceMeetSettings: mocks.update,
  InternalApiError: mocks.Error,
}));
vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock('next-intl', () => ({
  useLocale: () => 'en',
  useTranslations: (namespace: string) => (key: string) =>
    `${namespace}.${key}`,
}));

import {
  WorkspaceMeetSettingsPage,
  WorkspaceMeetSettingsPanel,
} from './workspace-meet-settings-page';

// Radix switches measure themselves; jsdom has no ResizeObserver.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const WS = '00000000-0000-4000-8000-0000000000a1';
const saved = {
  roomDefaults: { skipLobby: true },
  roomMiraEnabled: true,
  revision: 2,
  updatedAt: '2026-11-29T03:00:00.000Z',
};
beforeEach(() => {
  vi.clearAllMocks();
  mocks.read.mockResolvedValue(saved);
  mocks.update.mockImplementation(async (_ws, payload) => ({
    ...saved,
    ...payload,
    revision: 3,
  }));
});
afterEach(cleanup);

function show() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <WorkspaceMeetSettingsPage wsId={WS} />
    </QueryClientProvider>
  );
}
const toggle = (field: string) =>
  screen.getByLabelText(`meet.workspace_settings.fields.${field}`);
const save = () =>
  screen.getByRole('button', { name: 'meet.workspace_settings.save' });

it('shows the workspace presets over the platform defaults', async () => {
  show();
  await screen.findByText('meet.workspace_settings.sections.joining');
  expect(toggle('skipLobby').getAttribute('aria-checked')).toBe('true');
  // Platform defaults fill every preset the workspace has not set.
  expect(toggle('saveChat').getAttribute('aria-checked')).toBe('true');
  expect(toggle('micsLocked').getAttribute('aria-checked')).toBe('false');
  expect((save() as HTMLButtonElement).disabled).toBe(true);
});

it('saves only presets that differ from the platform', async () => {
  show();
  await screen.findByText('meet.workspace_settings.sections.joining');
  fireEvent.click(toggle('micsLocked'));
  fireEvent.click(toggle('roomMiraEnabled'));
  fireEvent.click(save());
  await waitFor(() =>
    expect(mocks.update).toHaveBeenCalledWith(WS, {
      roomDefaults: { skipLobby: true, micsLocked: true },
      roomMiraEnabled: false,
    })
  );
  await waitFor(() =>
    expect((save() as HTMLButtonElement).disabled).toBe(true)
  );
});

it('returns every preset to the platform defaults', async () => {
  show();
  await screen.findByText('meet.workspace_settings.sections.joining');
  fireEvent.click(
    screen.getByRole('button', { name: 'meet.workspace_settings.reset' })
  );
  expect(toggle('skipLobby').getAttribute('aria-checked')).toBe('false');
  fireEvent.click(save());
  await waitFor(() =>
    expect(mocks.update).toHaveBeenCalledWith(WS, {
      roomDefaults: {},
      roomMiraEnabled: true,
    })
  );
});

it('explains a missing permission without offering a retry', async () => {
  mocks.read.mockRejectedValue(new mocks.Error('Forbidden', 403));
  show();
  expect((await screen.findByRole('alert')).textContent).toContain(
    'meet.workspace_settings.forbidden'
  );
  expect(screen.queryByText('meet.workspace_settings.retry')).toBeNull();
});

it('offers a retry when the defaults cannot load', async () => {
  mocks.read.mockRejectedValueOnce(new Error('down'));
  show();
  fireEvent.click(await screen.findByText('meet.workspace_settings.retry'));
  await screen.findByText('meet.workspace_settings.sections.joining');
});

it('renders the dialog panel without duplicating the shell page heading', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <WorkspaceMeetSettingsPanel wsId={WS} />
    </QueryClientProvider>
  );
  await screen.findByText('meet.workspace_settings.sections.joining');
  expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
  expect(screen.queryByText('meet.workspace_settings.title')).toBeNull();
  expect(toggle('skipLobby').getAttribute('aria-checked')).toBe('true');
});

it('keeps the default room language with other presets and resets it', async () => {
  mocks.read.mockResolvedValue({
    ...saved,
    roomDefaults: { skipLobby: true, assistantLanguage: 'vi-VN' },
  });
  show();
  await screen.findByText('meet.workspace_settings.sections.joining');
  expect(toggle('assistantLanguage').getAttribute('role')).toBe('combobox');
  expect(toggle('assistantLanguage').textContent).toContain('Vietnamese');
  fireEvent.click(toggle('micsLocked'));
  fireEvent.click(save());
  await waitFor(() =>
    expect(mocks.update).toHaveBeenCalledWith(WS, {
      roomDefaults: {
        skipLobby: true,
        assistantLanguage: 'vi-VN',
        micsLocked: true,
      },
      roomMiraEnabled: true,
    })
  );
  await waitFor(() =>
    expect((save() as HTMLButtonElement).disabled).toBe(true)
  );
  fireEvent.click(
    screen.getByRole('button', { name: 'meet.workspace_settings.reset' })
  );
  expect(toggle('assistantLanguage').textContent).toContain(
    'meet.workspace_settings.fields.assistantLanguage_personal'
  );
});
