import 'server-only';
import { MEETING_APP } from '../../../runtime';

/**
 * Mira web search is on by default. The Worker var `MEET_MIRA_SEARCH_ENABLED`
 * set to `false` or `0` is the kill switch; any other value keeps it on.
 * Parley never searches: its scenario material is private simulation content.
 */
export function isMeetMiraSearchEnabled() {
  if (MEETING_APP === 'parley') return false;
  const flag = process.env.MEET_MIRA_SEARCH_ENABLED?.trim().toLowerCase();
  return flag !== 'false' && flag !== '0';
}
