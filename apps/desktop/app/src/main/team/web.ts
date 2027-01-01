import type { TeamScreenId } from '../../shared/team/screens.ts';
import { inTime, readBytes, type Web } from '../account-web.ts';
import { APP_ORIGIN } from '../config.ts';
import { gateFetch } from '../offline/gate.ts';

/** Far more than one page of a list. */
const MOST_BYTES = 256 * 1_024;

/** All that is ever asked for these screens. Nothing makes an address of its own. */
const AT: Readonly<Record<TeamScreenId, string>> = {
  deployments: '/admin/api/v1/infrastructure/deployment-feed',
};

/** `later` is everything that is neither an answer nor a clear no. */
export type TeamReply = { answer: unknown } | 'no' | 'later';

/**
 * Asks once, with the sign-in of the website. It only reads. Nobody can stop it
 * before its limit: the answer may bring the next sign-in.
 */
export async function askTeam(
  web: Web,
  screen: TeamScreenId,
  query: Readonly<Record<string, string>>
): Promise<TeamReply> {
  const address = `${APP_ORIGIN}${AT[screen]}?${new URLSearchParams(query)}`;
  try {
    return await inTime(async (stop): Promise<TeamReply> => {
      const answer = await gateFetch(web, address, {
        method: 'GET',
        headers: { accept: 'application/json' },
        credentials: 'include',
        cache: 'no-store',
        // The sign-in goes to this address and nowhere else.
        redirect: 'error',
        signal: stop,
      });
      const drop = (reply: 'no' | 'later') => {
        void answer.body?.cancel().catch(() => {});
        return reply;
      };
      // A 401 can come from a sign-in that is just being renewed.
      if (answer.status === 403) return drop('no');
      const type = answer.headers.get('content-type') ?? '';
      if (answer.status !== 200 || !/^application\/json\b/i.test(type))
        return drop('later');
      const bytes = await readBytes(answer, stop, MOST_BYTES);
      return { answer: JSON.parse(bytes.toString('utf8')) };
    });
  } catch {
    // The error could name the address. Nobody needs more than this.
    return 'later';
  }
}
