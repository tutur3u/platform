import type { ChatActivity } from '../chat/types';
import { namedIn } from '../data/names';
import type { Store } from '../db/store';

/** Letters without their accents and nothing between words, as a site writes a name into an address: "Đỗ An" is "/do-an". */
function bare(text: string) {
  // Each letter written in numbers by itself: a sign that stands for nothing, as in "100%", hides no other.
  const said = text.replace(/(?:%[\da-f]{2})+/gi, (signs) => Buffer.from(signs.replaceAll('%', ''), 'hex').toString('utf8'));
  return said.replace(/đ/gi, 'd').normalize('NFD').replace(/\p{M}+/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

const JOINED_MIN = 6;
const close = (text: string) => text.replaceAll(' ', '');

/**
 * What answers keep of the web about a record that is deleted for good. A page can have the name of the record in its title
 * and its address. That is seen when it is spelled there. After a search with words that the person allowed, which are not
 * kept, nobody can tell, so all pages of those answers go, wherever the chat lists them again. `made` is when the record was.
 */
export function forgetPages(store: Store, titles: readonly string[], made: number) {
  const bares = titles.map(bare);
  const names = namedIn(bares, true);
  // Also written as one word, as the name of a site often is. A short one would stand inside too many others.
  const joined = namedIn(bares.map(close).filter((name) => name.length >= JOINED_MIN), false);
  const named = (text: string) => { const said = bare(text); return names(said) || joined(close(said)); };
  const rows = store.db.query(`SELECT id, thread_id AS chat, created_at AS at, activity FROM chat_turns
    WHERE json_valid(activity) AND json_type(activity, '$.web') = 'object' ORDER BY seq`).all() as { id: string; chat: string; at: number; activity: string }[];
  const all = rows.map((row) => ({ ...row, activity: JSON.parse(row.activity) as ChatActivity }));
  const gone = new Map<string, Set<string>>();
  for (const { chat, at, activity: { web } } of all) {
    const allowed = at >= made && web!.searches?.some(({ words }) => !words);
    for (const { title, address } of web!.pages ?? []) if (allowed || named(title) || named(address)) gone.set(chat, (gone.get(chat) ?? new Set()).add(address));
  }
  for (const { id, chat, activity } of all) {
    const left = (address: string) => !gone.get(chat)?.has(address);
    const kept = (words?: string) => Boolean(words) && left(words!) && !named(words!);
    const web = { ...activity.web!, searches: (activity.web!.searches ?? []).map((search) => kept(search.words) ? search : {}), pages: (activity.web!.pages ?? []).filter(({ address }) => left(address)) };
    const steps = Array.isArray(activity.steps) ? activity.steps.map((step) => {
      if (!step.lookup?.web || !step.lookup.words || kept(step.lookup.words)) return step;
      const { words: _, ...lookup } = step.lookup;
      return { ...step, lookup };
    }) : activity.steps;
    const now = JSON.stringify({ ...activity, web, steps });
    if (now !== JSON.stringify(activity)) store.db.query('UPDATE chat_turns SET activity = ? WHERE id = ?').run(now, id);
  }
}
