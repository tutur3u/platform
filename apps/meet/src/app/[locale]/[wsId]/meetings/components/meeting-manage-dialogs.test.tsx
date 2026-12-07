// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  title: vi.fn(),
  saveName: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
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
  deleteWorkspaceMeeting: api.remove,
  InternalApiError: api.Error,
  updateMeetCallTitle: api.title,
  updateWorkspaceMeeting: api.update,
  saveWorkspaceMeetingName: api.saveName,
}));
vi.mock('next-intl', async () => {
  const messages = (await import('../../../../../../messages/en.json'))
    .default as Record<string, unknown>;
  const lookup = (path: string) =>
    path
      .split('.')
      .reduce<unknown>(
        (node, key) => (node as Record<string, unknown> | undefined)?.[key],
        messages
      );
  return {
    useLocale: () => 'en',
    useTranslations: (namespace: string) => (key: string) =>
      String(lookup(`${namespace}.${key}`) ?? `${namespace}.${key}`),
  };
});
vi.mock('@tuturuuu/ui/dialog', () => {
  const Part = ({ children }: { children?: ReactNode }) => <>{children}</>;
  return {
    Dialog: ({ open, children }: { open: boolean; children: ReactNode }) =>
      open ? <>{children}</> : null,
    DialogClose: Part,
    DialogContent: Part,
    DialogFooter: Part,
    DialogHeader: Part,
    DialogTitle: Part,
  };
});
vi.mock('@tuturuuu/ui/alert-dialog', () => {
  const Part = () => null;
  return {
    AlertDialog: Part,
    AlertDialogCancel: Part,
    AlertDialogContent: Part,
    AlertDialogDescription: Part,
    AlertDialogFooter: Part,
    AlertDialogHeader: Part,
    AlertDialogTitle: Part,
  };
});
vi.mock('@tuturuuu/ui/custom/date-time-field', () => ({
  DateTimeField: ({ onChange }: { onChange: (value: Date) => void }) => (
    <button
      onClick={() => onChange(new Date('2030-01-02T03:00:00.000Z'))}
      type="button"
    >
      Pick time
    </button>
  ),
}));
vi.mock('@tuturuuu/ui/sonner', () => ({ toast: { error: vi.fn() } }));

import { MeetingManageDialogs } from './meeting-manage-dialogs';
import type { ScheduledMeeting } from './types';

const meeting: ScheduledMeeting = {
  id: 'meeting',
  name: 'Standup',
  time: null,
  createdAt: '2026-11-01T00:00:00.000Z',
  creatorId: 'creator',
  calendar: null,
};

function open(target = meeting) {
  const onChanged = vi.fn();
  render(
    <MeetingManageDialogs
      wsId="ws"
      target={{ kind: 'edit', meeting: target }}
      onClose={() => {}}
      onChanged={onChanged}
    />
  );
  return onChanged;
}

beforeEach(() => {
  api.title.mockResolvedValue({ name: 'Weekly sync' });
  api.update.mockResolvedValue({});
  api.saveName.mockResolvedValue({});
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it('renames through the live title route, then saves the stored name without moving the meeting', async () => {
  const onChanged = open();
  fireEvent.change(screen.getByLabelText('Name'), {
    target: { value: 'Weekly sync' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await vi.waitFor(() => expect(onChanged).toHaveBeenCalled());
  expect(api.title).toHaveBeenCalledWith('meeting', 'Weekly sync');
  // The workspace route retitles the meeting's Calendar event; no time is
  // sent, so the meeting stays where it is.
  expect(api.saveName).toHaveBeenCalledWith('ws', 'meeting', 'Weekly sync', {
    previousName: 'Standup',
  });
  expect(api.update).not.toHaveBeenCalled();
});

it('keeps a saved rename when retitling the Calendar event fails', async () => {
  api.saveName.mockRejectedValue(new api.Error('Server error', 500));
  const onChanged = open();
  fireEvent.change(screen.getByLabelText('Name'), {
    target: { value: 'Weekly sync' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await vi.waitFor(() => expect(onChanged).toHaveBeenCalled());
  expect(screen.queryByRole('alert')).toBeNull();
});

it('shows a stored default as an empty, localized field', () => {
  open({ ...meeting, name: 'Untitled meeting' });
  const input = screen.getByLabelText('Name') as HTMLInputElement;
  expect(input.value).toBe('');
  expect(input.placeholder).toBe('Weekly sync');
  expect(input.maxLength).toBe(255);
});

it('explains a refused rename', async () => {
  api.title.mockRejectedValue(new api.Error('Permission denied', 403));
  open();
  fireEvent.change(screen.getByLabelText('Name'), {
    target: { value: 'Mine now' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect((await screen.findByRole('alert')).textContent).toBe(
    'Only the meeting host or a workspace admin can change this meeting.'
  );
});

it('moves a meeting in the workspace that owns it, not the page workspace', async () => {
  const onChanged = open({ ...meeting, wsId: 'owner-ws' });
  fireEvent.click(screen.getByRole('button', { name: 'Pick time' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await vi.waitFor(() => expect(onChanged).toHaveBeenCalled());
  expect(api.saveName).toHaveBeenCalledWith('owner-ws', 'meeting', 'Standup', {
    previousName: 'Standup',
    time: '2030-01-02T03:00:00.000Z',
  });
});

it('renames a meeting in the workspace that owns it, not the page workspace', async () => {
  const onChanged = open({ ...meeting, wsId: 'owner-ws' });
  fireEvent.change(screen.getByLabelText('Name'), {
    target: { value: 'Weekly sync' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await vi.waitFor(() => expect(onChanged).toHaveBeenCalled());
  expect(api.saveName).toHaveBeenCalledWith(
    'owner-ws',
    'meeting',
    'Weekly sync',
    { previousName: 'Standup' }
  );
});

it('moves a meeting in the page workspace when no owner is set', async () => {
  const onChanged = open();
  fireEvent.click(screen.getByRole('button', { name: 'Pick time' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await vi.waitFor(() => expect(onChanged).toHaveBeenCalled());
  expect(api.saveName).toHaveBeenCalledWith('ws', 'meeting', 'Standup', {
    previousName: 'Standup',
    time: '2030-01-02T03:00:00.000Z',
  });
});
