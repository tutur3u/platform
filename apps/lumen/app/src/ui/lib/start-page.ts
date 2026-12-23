import type { Directory } from '../../workspaces/catalog';
import { api } from '../api';
import { goBack } from './same-place';

const WAIT_MS = 3_000;

/** Only the link that Lumen opens itself with carries a session. It leads to the main address, which is also the first project's own. */
export const justStarted = ({ pathname, hash }: Pick<Location, 'pathname' | 'hash'>) => pathname === '/' && /[#&]token=/.test(hash);

/** Where the project is that opens with Lumen, or nothing when this page is it already. Without an answer this page stays. */
export async function startPage(): Promise<string | undefined> {
  const list = await api<Directory>('/api/workspaces', { signal: AbortSignal.timeout(WAIT_MS) }).catch(() => undefined);
  return list?.opens && list.opens !== list.root ? `/project/${list.opens}` : undefined;
}

/** Where a start leads instead of this page. After an update that is nowhere: what was open before it comes first. */
export async function elsewhere(started: boolean): Promise<string | undefined> {
  return !await goBack() && started ? startPage() : undefined;
}
