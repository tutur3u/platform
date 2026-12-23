import { redirect } from 'next/navigation';
import { getCalendarAppOrigin } from '@/lib/calendar-app-url';

interface PageProps {
  params: Promise<{ wsId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

// The calendar experience has moved to the dedicated calendar app
// (apps/calendar), which serves each workspace's calendar at its root path.
// This route now redirects there to preserve existing links, including those
// that open one event on its day.
export default async function CalendarRedirectPage({
  params,
  searchParams,
}: PageProps) {
  const { wsId } = await params;
  const query = await searchParams;
  const url = new URL(`${getCalendarAppOrigin()}/${wsId}`);
  for (const key of ['eventId', 'date']) {
    const [value] = [query[key]].flat();
    if (value) url.searchParams.set(key, value);
  }
  redirect(url.toString());
}
