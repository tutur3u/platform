import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { BoardSyncVerification } from '../board-sync-verification';

const mocks = vi.hoisted(() => ({
  available: true,
  dialog: null as {
    state: { isOpen: boolean; realtimeEnabled?: boolean };
  } | null,
}));

vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('../../providers/task-dialog-provider', () => ({
  useOptionalTaskDialogContext: () => mocks.dialog,
}));
vi.mock('@tuturuuu/ui/custom/realtime-verification', () => ({
  RealtimeVerificationChallenge: ({
    onToken,
  }: {
    onToken: (token: string) => void;
  }) => (
    <button type="button" onClick={() => onToken('solved')}>
      check
    </button>
  ),
  useRealtimeVerificationAvailable: () => mocks.available,
}));

beforeEach(() => {
  mocks.available = true;
  mocks.dialog = null;
});

it('shows the shared check and hands over its token', () => {
  const onVerify = vi.fn();
  render(<BoardSyncVerification state="required" onVerify={onVerify} />);
  expect(screen.getByText('sync_blocked_description')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'check' }));
  expect(onVerify).toHaveBeenCalledExactlyOnceWith('solved');
});

it('offers Reload when the check cannot load or was not confirmed', () => {
  mocks.available = false;
  const { rerender } = render(
    <BoardSyncVerification state="required" onVerify={vi.fn()} />
  );
  expect(screen.getByText('sync_verification_unavailable')).toBeVisible();
  expect(screen.getByRole('button', { name: 'reload_page' })).toBeVisible();

  mocks.available = true;
  rerender(<BoardSyncVerification state="unresolved" onVerify={vi.fn()} />);
  expect(screen.getByText('sync_verification_unconfirmed')).toBeVisible();
  expect(screen.getByRole('button', { name: 'reload_page' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'check' })).toBeNull();
});

it('leaves the check to an open task that syncs live', () => {
  mocks.dialog = { state: { isOpen: true, realtimeEnabled: true } };
  const { rerender } = render(
    <BoardSyncVerification state="required" onVerify={vi.fn()} />
  );
  expect(screen.queryByTestId('board-sync-verification')).toBeNull();

  // A dialog without live sync has no check of its own.
  mocks.dialog = { state: { isOpen: true, realtimeEnabled: false } };
  rerender(<BoardSyncVerification state="required" onVerify={vi.fn()} />);
  expect(screen.getByTestId('board-sync-verification')).toBeInTheDocument();
});
