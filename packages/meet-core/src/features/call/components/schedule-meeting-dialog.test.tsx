// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { InternalApiError } from '@tuturuuu/internal-api';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import {
  ScheduleMeetingDialog,
  type ScheduleMeetingServices,
} from './schedule-meeting-dialog';

const toast = vi.hoisted(() => ({
  error: vi.fn(),
  success: vi.fn(),
  warning: vi.fn(),
}));
vi.mock('@tuturuuu/ui/sonner', () => ({ toast }));

const m = messages.meet.meetings;
const guestsT = messages.calendar.native_guests;
const MEETING_WS = '00000000-0000-4000-8000-0000000000aa';
const EVENT = '00000000-0000-4000-8000-0000000000bb';

const services = {
  createMeeting: vi.fn(),
  inviteGuests: vi.fn(),
} satisfies Record<keyof ScheduleMeetingServices, unknown>;

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  services.createMeeting.mockResolvedValue({
    meeting: { id: 'meeting', ws_id: MEETING_WS },
    calendarEvent: {
      id: EVENT,
      start_at: '2030-01-01T00:00:00.000Z',
      end_at: '2030-01-01T01:00:00.000Z',
      url: 'https://tuturuuu.com/calendar/event',
    },
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

async function scheduleWithGuest() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <ScheduleMeetingDialog
          onCreated={vi.fn()}
          onOpenChange={vi.fn()}
          open
          services={services as unknown as ScheduleMeetingServices}
          wsId="team"
        />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  fireEvent.change(screen.getByLabelText(m.name), {
    target: { value: 'Planning' },
  });
  const email = screen.getByLabelText(guestsT.email_label);
  fireEvent.change(email, { target: { value: 'lan@example.com' } });
  fireEvent.click(screen.getByRole('button', { name: guestsT.add_email }));
  fireEvent.submit(screen.getByLabelText(m.name).closest('form') as Element);
  await waitFor(() => expect(services.inviteGuests).toHaveBeenCalled());
  expect(services.inviteGuests).toHaveBeenCalledWith(
    MEETING_WS,
    EVENT,
    expect.objectContaining({
      guests: [{ source: 'email', email: 'lan@example.com' }],
      notify: true,
    })
  );
}

it('says only some invitations went out when the rest were not sent', async () => {
  services.inviteGuests.mockResolvedValue({
    added: 1,
    delivery: { queued: 0, suppressed: 1, throttled: 0, duplicates: 0 },
  });
  await scheduleWithGuest();
  await waitFor(() => expect(toast.warning).toHaveBeenCalled());
  expect(toast.warning.mock.calls[0]?.[0]).toBe(
    "Meeting scheduled. 1 invitation email wasn't sent."
  );
  expect(toast.error).not.toHaveBeenCalled();
  expect(toast.success).not.toHaveBeenCalled();
});

it('reports guests as not invited only when the invite request fails', async () => {
  services.inviteGuests.mockRejectedValue(
    new InternalApiError('gateway loop detected', 508)
  );
  await scheduleWithGuest();
  await waitFor(() =>
    expect(toast.error).toHaveBeenCalledWith(
      m.schedule_invite_failed,
      expect.objectContaining({ action: expect.anything() })
    )
  );
  expect(toast.success).not.toHaveBeenCalled();
  expect(toast.warning).not.toHaveBeenCalled();
});

it('confirms the meeting alone when every invitation is queued', async () => {
  services.inviteGuests.mockResolvedValue({
    added: 1,
    delivery: { queued: 1, suppressed: 0, throttled: 0, duplicates: 0 },
  });
  await scheduleWithGuest();
  await waitFor(() =>
    expect(toast.success).toHaveBeenCalledWith(
      m.scheduled,
      expect.objectContaining({ action: expect.anything() })
    )
  );
  expect(toast.error).not.toHaveBeenCalled();
  expect(toast.warning).not.toHaveBeenCalled();
});
