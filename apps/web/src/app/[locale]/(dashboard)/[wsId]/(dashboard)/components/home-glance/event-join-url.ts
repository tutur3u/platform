import type { CalendarEvent } from '@tuturuuu/types/primitives/calendar-event';
import { decodeRoomCode, meetRoomUrl } from '@tuturuuu/utils/meet-room-code';

const TUTURUUU_MEET_HOSTS = new Set(['tuturuuu.com', 'meet.tuturuuu.com']);
// These services also have pages that forward to any site, so the address has
// to be a meeting's own.
const GOOGLE_MEETING = /^\/[a-z]{3}-[a-z]{4}-[a-z]{3}\/?$/iu;
const TEAMS_MEETING = /^\/(?:l\/meetup-join|meet)\/./iu;
const ZOOM_MEETING = /^\/(?:j|my|w|wc\/join)\/[\w.-]+\/?$/iu;

function isOtherMeeting({ hostname, pathname }: URL) {
  if (hostname === 'meet.google.com') return GOOGLE_MEETING.test(pathname);
  if (hostname === 'teams.microsoft.com' || hostname === 'teams.live.com')
    return TEAMS_MEETING.test(pathname);
  return (
    (hostname === 'zoom.us' || hostname.endsWith('.zoom.us')) &&
    ZOOM_MEETING.test(pathname)
  );
}

function meetingUrlFromLocation(location: string) {
  if (!URL.canParse(location)) return undefined;
  const url = new URL(location);
  if (url.protocol !== 'https:' || url.username || url.password || url.port)
    return undefined;
  if (TUTURUUU_MEET_HOSTS.has(url.hostname)) {
    const code = /\/r\/([\da-z-]{26,36})$/iu.exec(url.pathname)?.[1];
    const meetingId = code ? decodeRoomCode(code) : null;
    return meetingId ? meetRoomUrl(meetingId) : undefined;
  }
  return isOtherMeeting(url) ? url.toString() : undefined;
}

/**
 * The address behind an event's Join button. An event's location and metadata
 * are free text that other people can write, so only a Tuturuuu Meet room or
 * a meeting's own https address on a known service becomes a button.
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
