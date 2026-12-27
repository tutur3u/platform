/** How many records make a map worth its room: two that are linked are said in one sentence. */
const LEAST = 3;

type Link = { source: string; target: string };

function neighbours(ids: Iterable<string>, edges: readonly Link[]) {
  const near = new Map<string, Set<string>>([...ids].map((id) => [id, new Set()]));
  for (const { source, target } of edges) {
    if (source === target || !near.has(source) || !near.has(target)) continue;
    near.get(source)!.add(target);
    near.get(target)!.add(source);
  }
  return near;
}

/** Whether at least three of these records hang together by links between themselves. Links to other records do not count. */
export function linkedTogether(ids: Iterable<string>, edges: readonly Link[]) {
  return [...neighbours(ids, edges).values()].some((others) => others.size >= LEAST - 1);
}

const plain = (text: string) => text.normalize('NFC').toLowerCase();
const LETTER = /[\p{L}\p{N}]/u;
/** Whether a text holds a name as whole words. */
function names(text: string, name: string) {
  if (name.length < 2) return false;
  for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + 1)) {
    if (!LETTER.test(text[at - 1] ?? '') && !LETTER.test(text[at + name.length] ?? '')) return true;
  }
  return false;
}

/**
 * Whether a question is about how records are connected, as far as its answer can tell: it names two of the cited records
 * that hang together, or at least half of what the answer cites was only found by following a link.
 */
export function aboutLinks(question: string, sources: readonly { id: string; title: string; linked?: boolean }[], edges: readonly Link[]) {
  const followed = sources.filter((source) => source.linked).length;
  if (followed >= 2 && followed * 2 >= sources.length) return true;
  const text = plain(question);
  const named = sources.map(({ id, title }) => ({ id, name: plain(title.trim()) })).filter(({ name }) => names(text, name));
  const near = neighbours(sources.map(({ id }) => id), edges);
  return named.some(({ id, name }) => {
    const reached = new Set([id]);
    for (const next of reached) for (const other of near.get(next) ?? []) reached.add(other);
    return named.some((other) => other.name !== name && reached.has(other.id));
  });
}
