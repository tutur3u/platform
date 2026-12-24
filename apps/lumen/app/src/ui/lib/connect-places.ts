import type { Source } from '../../mind/types';
import { api } from '../api';
import { askWholeFolders } from './whole-folder';

/** What became of folders and zips that were chosen together. */
export interface Connected {
  cancelled?: boolean;
  /** Not connected yet, because the person is asked first. */
  whole?: { name: string; path: string }[];
  sources?: Source[]; added: string[]; refused: { name: string; reason: string }[]; already: number;
}
/** As many places as one request takes. */
const AT_ONCE = 50;

/** Connects these places. `whole`: the person said yes to those that hold nearly everything of them. `pictures`: they read that words in pictures are read too. */
async function send(paths: readonly string[], whole = false, pictures = false) {
  const all = { added: [], refused: [], already: 0, whole: [], sources: [] } as Required<Omit<Connected, 'cancelled'>>;
  for (let at = 0; at < paths.length; at += AT_ONCE) {
    const reply = await api<Connected>('/api/mind/sources', { method: 'POST', body: { paths: paths.slice(at, at + AT_ONCE), ...(whole && { whole }), ...(pictures && { pictures }) } });
    all.added.push(...reply.added);
    all.refused.push(...reply.refused);
    all.whole.push(...reply.whole ?? []);
    all.already += reply.already;
    // The list always holds all of them.
    all.sources = reply.sources ?? all.sources;
  }
  return all;
}

/** Asks once for all whole folders of an answer, and connects them after a yes. */
export async function connectWhole({ whole }: Connected, tell: (result: Connected) => void, back?: HTMLElement | null, pictures = false) {
  if (whole?.length && await askWholeFolders(whole.map(({ name }) => name), back)) tell(await send(whole.map(({ path }) => path), true, pictures));
}

/** Connects what was named or dropped, and says what came of it. Whole folders are asked about after that, so they hold up nothing else. `back` gets the keyboard after the question. */
export async function connectPlaces(paths: readonly string[], tell: (result: Connected) => void, back?: HTMLElement | null, pictures = false) {
  const first = await send(paths, false, pictures);
  tell(first);
  await connectWhole(first, tell, back, pictures);
}
