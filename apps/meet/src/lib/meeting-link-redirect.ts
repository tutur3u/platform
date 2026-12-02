import { MEETING_DETAILS_VIEW } from '@tuturuuu/meet-core/features/call/lib/meeting-details-path';
import { encodeRoomCode } from '@tuturuuu/meet-core/features/call/lib/room-code';

/**
 * Exactly `/<ws>/meetings/<uuid>`, with an optional `en`/`vi` prefix and
 * trailing slash. The locale and `meetings` literals are case-sensitive like
 * the routes they stand for; only the id's hex digits may be uppercase. The
 * workspace segment cannot start with `_` or `.`, so framework paths
 * (`/_next/...`) never match, and repeated slashes do not.
 */
const MEETING_URL =
  /^\/(?:(en|vi)\/)?[A-Za-z0-9-][A-Za-z0-9_-]{0,63}\/meetings\/([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})\/?$/u;
const RESERVED_WORKSPACE = /^\/(?:(?:en|vi)\/)?api\//u;

/**
 * A meeting URL (`/<ws>/meetings/<id>`) is what short links and shared
 * canonical links store, so opening one goes to the meeting's room lobby
 * (`/r/<code>`), where sign-in, guest admission and host approval apply.
 * In-app Details links add `?view=details` and stay on the details page.
 *
 * Returns the room path, or null when the URL is not exactly a bare meeting
 * URL. The target is built only from the locale and the meeting id, so no
 * part of the request can choose another destination.
 */
export function meetingLinkRedirect(
  pathname: string,
  searchParams: URLSearchParams
): string | null {
  if (searchParams.has('view', MEETING_DETAILS_VIEW)) return null;
  if (RESERVED_WORKSPACE.test(pathname)) return null;
  const match = MEETING_URL.exec(pathname);
  if (!match?.[2]) return null;
  const locale = match[1] ? `/${match[1]}` : '';
  return `${locale}/r/${encodeRoomCode(match[2].toLowerCase())}`;
}
