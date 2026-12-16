// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
});

const mocks = vi.hoisted(() => ({
  phone: false,
  renameMeetCall: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}));

vi.mock('@tuturuuu/internal-api', () => ({
  renameMeetCall: mocks.renameMeetCall,
}));

vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: {
    error: mocks.toastError,
    success: mocks.toastSuccess,
  },
}));

vi.mock('../phone/use-phone-chrome', () => ({
  usePhoneViewport: () => mocks.phone,
}));

import { MeetingInfoButton } from './meeting-info-dialog';

const VALID_MEETING_ID = '5e5217de-7d59-47e1-955c-74996c4b7b94';

function renderInfo(
  props: Partial<React.ComponentProps<typeof MeetingInfoButton>> = {}
) {
  const onRenamed = props.onRenamed ?? vi.fn();
  const queryClient = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  });
  const result = render(
    <QueryClientProvider client={queryClient}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <MeetingInfoButton
          canManage={props.canManage ?? true}
          meetingId={props.meetingId ?? VALID_MEETING_ID}
          onRenamed={onRenamed}
          presenceOnly={props.presenceOnly}
          renameRestricted={props.renameRestricted}
          solo={props.solo}
          title={props.title ?? 'Design Review'}
        />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  return { ...result, onRenamed };
}

afterEach(() => {
  cleanup();
  mocks.phone = false;
  mocks.renameMeetCall.mockReset();
  mocks.toastError.mockReset();
  mocks.toastSuccess.mockReset();
});

describe('MeetingInfoButton', () => {
  it('renders an icon-only 44px top-bar trigger named "Meeting info"', () => {
    renderInfo();
    const trigger = screen.getByRole('button', { name: 'Meeting info' });
    expect(trigger.textContent).toBe('');
    expect(trigger.className).toContain('size-11');
    expect(trigger.className).toContain('rounded-full');
  });

  it('opens in read-only mode by default with copy link and room code', async () => {
    renderInfo({ title: 'Sprint Sync' });
    fireEvent.click(screen.getByRole('button', { name: 'Meeting info' }));

    expect(
      await screen.findByRole('dialog', { name: 'Meeting info' })
    ).toBeTruthy();
    expect(
      document.querySelector('[data-slot="meeting-info-title"]')?.textContent
    ).toBe('Sprint Sync');
    // Read-only by default: no text input until Edit is clicked.
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Copy link' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Copy code' })).toBeTruthy();
  });

  it('hides the Edit button when the user is not allowed to rename', async () => {
    renderInfo({ canManage: false, title: 'All Hands' });
    fireEvent.click(screen.getByRole('button', { name: 'Meeting info' }));

    await screen.findByRole('dialog', { name: 'Meeting info' });
    expect(
      document.querySelector('[data-slot="meeting-info-title"]')?.textContent
    ).toBe('All Hands');
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('hides Edit and shows the workspace restriction note when renameRestricted', async () => {
    renderInfo({ canManage: true, renameRestricted: true, title: 'Locked' });
    fireEvent.click(screen.getByRole('button', { name: 'Meeting info' }));

    await screen.findByRole('dialog', { name: 'Meeting info' });
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(
      screen.getByText(messages.meet.call.room_admin_workspace_required)
    ).toBeTruthy();
  });

  it('cancels editing on Escape without saving or closing the dialog', async () => {
    renderInfo({ title: 'Architecture Review' });
    fireEvent.click(screen.getByRole('button', { name: 'Meeting info' }));
    await screen.findByRole('dialog', { name: 'Meeting info' });

    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const input = screen.getByRole('textbox', { name: 'Meeting title' });
    fireEvent.change(input, { target: { value: 'Temporary Draft' } });
    fireEvent.keyDown(input, { key: 'Escape' });

    // Back in read-only mode, dialog still open, original title intact.
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Meeting info' })).toBeTruthy();
    expect(
      document.querySelector('[data-slot="meeting-info-title"]')?.textContent
    ).toBe('Architecture Review');
    expect(mocks.renameMeetCall).not.toHaveBeenCalled();
  });

  it('saves optimistically on Enter and notifies other participants via onRenamed', async () => {
    let resolveRename!: (value: { name: string }) => void;
    mocks.renameMeetCall.mockReturnValue(
      new Promise<{ name: string }>((resolve) => {
        resolveRename = resolve;
      })
    );
    const { onRenamed } = renderInfo({ title: 'Weekly Sync' });
    fireEvent.click(screen.getByRole('button', { name: 'Meeting info' }));
    await screen.findByRole('dialog', { name: 'Meeting info' });

    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const input = screen.getByRole('textbox', { name: 'Meeting title' });
    fireEvent.change(input, { target: { value: 'Q4 Roadmap' } });
    fireEvent.submit(input.closest('form')!);

    // Optimistic display updates immediately before the server resolves.
    await waitFor(() => {
      expect(
        document.querySelector('[data-slot="meeting-info-title"]')?.textContent
      ).toBe('Q4 Roadmap');
    });
    expect(mocks.renameMeetCall).toHaveBeenCalledWith(
      VALID_MEETING_ID,
      'Q4 Roadmap'
    );

    resolveRename({ name: 'Q4 Roadmap' });
    await waitFor(() => {
      expect(onRenamed).toHaveBeenCalledWith('Q4 Roadmap');
    });
  });

  it('rolls back the optimistic title and shows an error toast on failure', async () => {
    let rejectRename!: (error: Error) => void;
    mocks.renameMeetCall.mockReturnValue(
      new Promise<{ name: string }>((_, reject) => {
        rejectRename = reject;
      })
    );
    const { onRenamed } = renderInfo({ title: 'Original Name' });
    fireEvent.click(screen.getByRole('button', { name: 'Meeting info' }));
    await screen.findByRole('dialog', { name: 'Meeting info' });

    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const input = screen.getByRole('textbox', { name: 'Meeting title' });
    fireEvent.change(input, { target: { value: 'Failing Name' } });
    fireEvent.submit(input.closest('form')!);

    await waitFor(() => {
      expect(
        document.querySelector('[data-slot="meeting-info-title"]')?.textContent
      ).toBe('Failing Name');
    });

    rejectRename(new Error('network error'));
    await waitFor(() => {
      expect(
        document.querySelector('[data-slot="meeting-info-title"]')?.textContent
      ).toBe('Original Name');
    });
    expect(mocks.toastError).toHaveBeenCalledWith(
      messages.meet.call.title_save_failed
    );
    expect(onRenamed).not.toHaveBeenCalled();
  });

  it('opens as a mobile bottom sheet drawer below 640px', async () => {
    mocks.phone = true;
    renderInfo({ title: 'Mobile Call', solo: true });
    fireEvent.click(screen.getByRole('button', { name: 'Meeting info' }));

    await waitFor(() => {
      expect(
        document.querySelector('[data-slot="drawer-content"]')
      ).toBeTruthy();
    });
    expect(
      document.querySelector('[data-slot="meeting-info-title"]')?.textContent
    ).toBe('Mobile Call');
  });

  it('keeps long links inside the desktop dialog: grid children and rows shrink', async () => {
    renderInfo({ title: 'Desktop Call' });
    fireEvent.click(screen.getByRole('button', { name: 'Meeting info' }));

    const dialog = await screen.findByRole('dialog', { name: 'Meeting info' });
    // DialogContent is a CSS grid: its children must be allowed to shrink.
    expect(dialog.className).toContain('[&>*]:min-w-0');
    const titleEl = dialog.querySelector('[data-slot="meeting-info-title"]');
    expect(titleEl?.closest('.space-y-4')?.className).toContain('min-w-0');
    const copyLink = screen.getByRole('button', { name: 'Copy link' });
    // Icon-only copy buttons leave the row's width to the truncated link.
    expect(copyLink.textContent).toBe('');
    expect(copyLink.parentElement?.className).toContain('min-w-0');
    expect(copyLink.parentElement?.querySelector('.truncate')).not.toBeNull();
  });
});
