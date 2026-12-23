import { expect, it, vi } from 'vitest';

const redirect = vi.hoisted(() => vi.fn());

vi.mock('next/navigation', () => ({ redirect }));
vi.mock('@/lib/calendar-app-url', () => ({
  getCalendarAppOrigin: () => 'https://calendar.example',
}));

import CalendarRedirectPage from './page';

async function landsOn(
  wsId: string,
  query: Record<string, string | string[] | undefined>
) {
  redirect.mockClear();
  await CalendarRedirectPage({
    params: Promise.resolve({ wsId }),
    searchParams: Promise.resolve(query),
  });
  expect(redirect).toHaveBeenCalledOnce();
  return redirect.mock.calls[0]?.[0];
}

it('opens the event an old link names, on its day', async () => {
  expect(
    await landsOn('personal', { eventId: 'event-1', date: '2026-12-23' })
  ).toBe('https://calendar.example/personal?eventId=event-1&date=2026-12-23');
});

it('opens the calendar when the link names no event', async () => {
  expect(await landsOn('personal', {})).toBe(
    'https://calendar.example/personal'
  );
});

it('passes nothing else on and stays on the Calendar app', async () => {
  expect(
    await landsOn('personal', {
      eventId: ['event-1&next=x', 'event-2'],
      next: 'https://evil.example',
    })
  ).toBe('https://calendar.example/personal?eventId=event-1%26next%3Dx');
});
