import type { CalendarEvent } from '@tuturuuu/types/primitives/calendar-event';
import { decodeRoomCode, meetRoomUrl } from '@tuturuuu/utils/meet-room-code';

const TUTURUUU_MEET_HOSTS = new Set(['tuturuuu.com', 'meet.tuturuuu.com']);
const OTHER_MEETING_HOSTS = new Set([
  'meet.google.com',
  'teams.live.com',
  'teams.microsoft.com',
  'zoom.us',
]);

function meetingUrlFromLocation(location: string) {
  if (!URL.canParse(location)) return undefined;
  const url = new URL(location);
  if (url.protocol !== 'https:' || url.username || url.password)
    return undefined;
  if (TUTURUUU_MEET_HOSTS.has(url.hostname)) {
    const code = /\/r\/([\da-z-]{26,36})$/iu.exec(url.pathname)?.[1];
    const meetingId = code ? decodeRoomCode(code) : null;
    return meetingId ? meetRoomUrl(meetingId) : undefined;
  }
  return OTHER_MEETING_HOSTS.has(url.hostname) ||
    url.hostname.endsWith('.zoom.us')
    ? url.toString()
    : undefined;
}

/**
 * The address behind an event's Join button. An event's location and metadata
 * are free text that other people can write, so only a Tuturuuu Meet room or
 * an https address on a known meeting service becomes a button.
 */
export function eventJoinUrl(
  event: Pick<CalendarEvent, 'location' | 'scheduling_metadata'>
) {
  const metadata = event.scheduling_metadata;
  if (
    metadata?.type === 'tuturuuu_meeting' &&
    typeof metadata.meeting_id === 'string'
  ) {
    const meetingId = decodeRoomCode(metadata.meeting_id);
    if (meetingId) return meetRoomUrl(meetingId);
  }
  return event.location
    ? meetingUrlFromLocation(event.location.trim())
    : undefined;
}
