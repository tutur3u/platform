import type { Directory, NotReady } from '../../workspaces/catalog';
import { api } from '../api';
import { goBack } from './same-place';

const WAIT_MS = 3_000;
const MISSED = 'lumen-start-missed';

/** The project that should have opened with Lumen and could not, why, and the name of the one that is open instead. */
export interface MissedStart { id: string; name: string; why: NotReady; opened?: string }

/** Only the link that Lumen opens itself with carries a session. */
const linked = ({ hash }: Pick<Location, 'hash'>) => /[#&]token=/.test(hash);
/** That link leads to the main address, which is also the first project's own. */
export const justStarted = ({ pathname, hash }: Pick<Location, 'pathname' | 'hash'>) => pathname === '/' && linked({ hash });
/** While the first project is deleted, the server leads that link on to the project that opens, before this page can ask. */
export const ledOn = ({ pathname, hash }: Pick<Location, 'pathname' | 'hash'>) => pathname !== '/' && linked({ hash });

/** For the page that opens now: another address is another page, so the note waits in this window. */
function leaveMissed(to: string, { missed, opens, workspaces }: Directory) {
  const projects = workspaces.flatMap((item) => item.projects);
  const name = missed && projects.find(({ id }) => id === missed.id)?.name;
  if (!missed || !name) return;
  const opened = projects.find(({ id }) => id === opens)?.name;
  try { sessionStorage.setItem(MISSED, JSON.stringify([to, { ...missed, name, ...(opened && { opened }) } satisfies MissedStart])); } catch { /* Then the other project opens without a word. */ }
}

/** Once, and only in the project that the start led to. */
export function takeMissed(): MissedStart | undefined {
  try {
    const [to, missed] = JSON.parse(sessionStorage.getItem(MISSED) ?? '[]') as [string?, MissedStart?];
    sessionStorage.removeItem(MISSED);
    return to === location.pathname ? missed : undefined;
  } catch { return undefined; }
}

/** Where the project is that opens with Lumen, or nothing when this page is it already. Without an answer this page stays. */
export async function startPage(): Promise<string | undefined> {
  const list = await api<Directory>('/api/workspaces', { signal: AbortSignal.timeout(WAIT_MS) }).catch(() => undefined);
  if (!list?.opens) return undefined;
  const to = list.opens === list.root ? '/' : `/project/${list.opens}`;
  // An update can come back to a project that is not the one that opens with Lumen. Nothing was missed there.
  if (location.pathname === '/' || location.pathname === to) leaveMissed(to, list);
  return to === '/' ? undefined : to;
}

/** Where a start leads instead of this page. After an update that is nowhere: what was open before it comes first. `led`: the server led here already. */
export async function elsewhere(started: boolean, led = false): Promise<string | undefined> {
  if (await goBack() || !(started || led)) return undefined;
  const to = await startPage();
  return started ? to : undefined;
}
