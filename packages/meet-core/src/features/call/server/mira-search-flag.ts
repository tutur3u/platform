import 'server-only';
import { MEETING_APP } from '../../../runtime';

/**
 * Room Mira web search stays off until the Worker var `MEET_MIRA_SEARCH_ENABLED` is
 * `true`, independently of every other Meet flag. Parley never searches: its
 * scenario material is private simulation content.
 */
export function isMeetMiraSearchEnabled() {
  return (
    MEETING_APP !== 'parley' && process.env.MEET_MIRA_SEARCH_ENABLED === 'true'
  );
}
