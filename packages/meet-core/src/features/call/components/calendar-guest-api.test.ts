import { addCalendarEventGuests } from '@tuturuuu/internal-api/calendar-guests';
import { describe, expect, it, vi } from 'vitest';
import { calendarGuestApiOptions } from './calendar-guest-api';

async function postedUrl(origin: string | undefined) {
  const fetch = vi.fn(
    async () =>
      new Response(JSON.stringify({ added: 1, delivery: null }), {
        headers: { 'Content-Type': 'application/json' },
      })
  );
  await addCalendarEventGuests(
    'ws-1',
    'event-1',
    { guests: [{ source: 'member', userId: 'user-1' }], notify: true },
    { ...calendarGuestApiOptions(origin), fetch }
  );
  // Browsers send the relative path; servers prefix the configured origin.
  return new URL(String(fetch.mock.calls[0]?.[0]), 'https://tuturuuu.com')
    .pathname;
}

describe('calendarGuestApiOptions', () => {
  it('sends shared-origin guest invites to the mounted Calendar API', async () => {
    expect(await postedUrl('https://tuturuuu.com')).toBe(
      '/calendar/api/v1/workspaces/ws-1/calendar/events/event-1/guests'
    );
  });

  it('keeps the default routing off the shared origin', async () => {
    expect(await postedUrl(undefined)).toBe(
      '/api/v1/workspaces/ws-1/calendar/events/event-1/guests'
    );
    expect(
      calendarGuestApiOptions('https://meet.tuturuuu.com')
    ).toBeUndefined();
    expect(calendarGuestApiOptions(undefined)).toBeUndefined();
    expect(
      calendarGuestApiOptions('https://tuturuuu.com.evil.test')
    ).toBeUndefined();
  });

  it('leaves non-API paths alone', () => {
    const resolve = calendarGuestApiOptions(
      'https://tuturuuu.com'
    )?.appBaseResolver;
    expect(resolve?.('/meet/r/abc')).toBe('/meet/r/abc');
  });
});
