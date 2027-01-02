import { net } from 'electron';
import { APP_ORIGIN } from '../config.ts';
import { gateFetch } from '../offline/gate.ts';

/** The page that `check.ts` shows. */
export const checkAddress = (language: 'en' | 'vi'): string =>
  `${APP_ORIGIN}/native-integrity/desktop-check?lang=${language}`;

const LONGEST = 2500;

/**
 * Whether the website has the page of the check for people. Nobody can sign in
 * on our own form without it. Only a plain yes of the website brings the form:
 * any other answer, none in time and an error lead to the website's sign-in.
 * It only chooses the page. The server asks for the check either way.
 */
export async function isCheckThere(
  language: 'en' | 'vi',
  signal: AbortSignal,
  web: Parameters<typeof gateFetch>[0] = net as never
): Promise<boolean> {
  try {
    const answer = await gateFetch(web, checkAddress(language), {
      ...{ credentials: 'omit', redirect: 'error', cache: 'no-store' },
      signal: AbortSignal.any([signal, AbortSignal.timeout(LONGEST)]),
    });
    void answer.body?.cancel().catch(() => {});
    return answer.status === 200;
  } catch {
    return false;
  }
}
