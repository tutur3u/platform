// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { createContext, type ReactNode, useContext } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import en from '../../../../../apps/meet/messages/en.json';
import vi_ from '../../../../../apps/meet/messages/vi.json';
import type { MeetAiSettings } from './ai-settings-contract';

const api = vi.hoisted(() => ({ read: vi.fn(), update: vi.fn() }));
vi.mock('@tuturuuu/internal-api/meet-call', () => ({
  readMeetAiSettings: api.read,
  updateMeetAiSettings: api.update,
}));
vi.mock('@tuturuuu/ui/select', async () => {
  const Choose = createContext<(value: string) => void>(() => {});
  return {
    Select: ({
      children,
      value,
      onValueChange,
    }: {
      children: ReactNode;
      value: string;
      onValueChange: (value: string) => void;
    }) => (
      <Choose.Provider value={onValueChange}>
        <div role="group" data-value={value}>
          {children}
        </div>
      </Choose.Provider>
    ),
    SelectTrigger: ({ children }: { children: ReactNode }) => (
      <div>{children}</div>
    ),
    SelectValue: ({ placeholder }: { placeholder: string }) => (
      <span data-placeholder={placeholder} />
    ),
    SelectContent: ({ children }: { children: ReactNode }) => (
      <div>{children}</div>
    ),
    SelectItem: ({
      children,
      value,
    }: {
      children: ReactNode;
      value: string;
    }) => {
      const choose = useContext(Choose);
      return (
        <button type="button" role="option" onClick={() => choose(value)}>
          {children}
        </button>
      );
    },
  };
});

import { MeetingAiSettingsPanel } from './meeting-ai-settings-panel';

const copy = en.meet.ai_settings;
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function settings(overrides: Partial<MeetAiSettings> = {}): MeetAiSettings {
  const models = [{ id: 'model-a', label: 'Model A' }];
  return {
    canManage: true,
    creditSource: { kind: 'host_workspace' },
    creditWorkspaces: [{ id: 'ws-2', name: 'Team Two' }],
    models: { chat: null, summary: 'model-a', transcription_notes: null },
    eligibleModels: {
      chat: models,
      summary: models,
      transcription_notes: models,
    },
    ...overrides,
  };
}

function show(canManage = true, messages: typeof en = en) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <MeetingAiSettingsPanel meetingId="room" canManage={canManage} />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

it('renders nothing and loads nothing for people who cannot manage it', () => {
  show(false);
  expect(api.read).not.toHaveBeenCalled();
  expect(screen.queryByText(copy.title)).toBeNull();
});

it('defaults to the hosting workspace and Automatic, with localized placeholders', async () => {
  api.read.mockResolvedValueOnce(settings());
  show();
  await screen.findByText(copy.credit_source);
  const selects = screen.getAllByRole('group');
  expect(selects[0]?.getAttribute('data-value')).toBe('host_workspace');
  expect(selects[1]?.getAttribute('data-value')).toBe('automatic');
  expect(selects[2]?.getAttribute('data-value')).toBe('model-a');
  expect(
    document.querySelector(
      `[data-placeholder="${copy.credit_source_placeholder}"]`
    )
  ).toBeTruthy();
  expect(
    document.querySelectorAll(`[data-placeholder="${copy.model_placeholder}"]`)
  ).toHaveLength(3);
  expect(api.read).toHaveBeenCalledWith('room');
});

it('patches the credit source and a task model, and keeps the saved response', async () => {
  api.read.mockResolvedValueOnce(settings());
  show();
  await screen.findByText(copy.credit_source);
  api.update.mockResolvedValueOnce(
    settings({ creditSource: { kind: 'workspace', workspaceId: 'ws-2' } })
  );
  fireEvent.click(screen.getByRole('option', { name: 'Team Two' }));
  await waitFor(() =>
    expect(screen.getAllByRole('group')[0]?.getAttribute('data-value')).toBe(
      'workspace:ws-2'
    )
  );
  expect(api.update).toHaveBeenLastCalledWith('room', {
    creditSource: { kind: 'workspace', workspaceId: 'ws-2' },
  });
  api.update.mockResolvedValueOnce(settings());
  const summary = screen.getAllByRole('group')[2] as HTMLElement;
  fireEvent.click(
    within(summary).getByRole('option', { name: 'Automatic · Model A' })
  );
  await waitFor(() => expect(api.update).toHaveBeenCalledTimes(2));
  expect(api.update).toHaveBeenLastCalledWith('room', {
    models: { summary: null },
  });
});

it('never shows a fallback notice in settings', async () => {
  api.read.mockResolvedValueOnce(settings());
  show();
  await screen.findByText(copy.credit_source);
  expect(screen.queryByText(copy.fallback_used)).toBeNull();
});

it('lets the host switch away from a revoked credit source', async () => {
  api.read.mockResolvedValueOnce(
    settings({ refusal: { code: 'credit_source_revoked' } })
  );
  show();
  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toContain(
    en.meet.ai_refusal.credit_source_revoked_host
  );
  fireEvent.click(
    within(alert).getByRole('button', {
      name: en.meet.ai_refusal.switch_source,
    })
  );
  // The revoked payer leaves the picker unset, so the hosting workspace is
  // a real change that saves rather than the stale default.
  const picker = screen.getAllByRole('group')[0] as HTMLElement;
  expect(picker.dataset.value).toBe('');
  api.update.mockResolvedValueOnce(settings());
  fireEvent.click(
    within(picker).getByRole('option', { name: copy.credit_host_workspace })
  );
  await waitFor(() =>
    expect(api.update).toHaveBeenCalledWith('room', {
      creditSource: { kind: 'host_workspace' },
    })
  );
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  expect((screen.getAllByRole('group')[0] as HTMLElement).dataset.value).toBe(
    'host_workspace'
  );
});

it('offers the owner fix action for a settings refusal', async () => {
  api.read.mockResolvedValueOnce(
    settings({
      refusal: {
        code: 'owner_must_enable',
        viewerIsOwner: true,
        enablePath: '/r/room?settingsTab=mira',
      },
    })
  );
  show();
  // Turning Mira on means accepting the current workspace terms, so the
  // owner's fix action is Accept terms.
  const fix = await screen.findByRole('link', {
    name: en.meet.ai_refusal.accept_terms,
  });
  expect(fix.getAttribute('href')).toBe('/r/room?settingsTab=mira');
});

it('explains a failed load and retries it, in Vietnamese too', async () => {
  api.read.mockRejectedValueOnce(
    Object.assign(new Error('x'), { status: 500 })
  );
  show(true, vi_);
  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toContain(vi_.meet.ai_settings.load_failed);
  api.read.mockResolvedValueOnce(settings());
  fireEvent.click(
    within(alert).getByRole('button', { name: vi_.meet.ai_settings.retry })
  );
  expect(
    await screen.findByText(vi_.meet.ai_settings.credit_source)
  ).toBeTruthy();
});

it('offers the workspace key only when the workspace has one, and saves it', async () => {
  api.read.mockResolvedValueOnce(
    settings({
      creditSource: { kind: 'workspace_key' },
      workspaceKeyAvailable: false,
    })
  );
  show();
  await screen.findByText(copy.credit_source);
  expect(
    screen.queryByRole('option', { name: copy.credit_workspace_key })
  ).toBeNull();
  cleanup();

  api.read.mockResolvedValueOnce(settings({ workspaceKeyAvailable: true }));
  show();
  await screen.findByText(copy.credit_source);
  api.update.mockResolvedValueOnce(
    settings({
      workspaceKeyAvailable: true,
      creditSource: { kind: 'workspace_key' },
    })
  );
  fireEvent.click(
    screen.getByRole('option', { name: copy.credit_workspace_key })
  );
  await waitFor(() =>
    expect(api.update).toHaveBeenLastCalledWith('room', {
      creditSource: { kind: 'workspace_key' },
    })
  );
  await waitFor(() =>
    expect(screen.getAllByRole('group')[0]?.getAttribute('data-value')).toBe(
      'workspace_key'
    )
  );
});
