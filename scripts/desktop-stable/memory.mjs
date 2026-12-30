// The made-up memory of a person. The engine of 1.0 saves it from one text.
// The engine that belongs to 1.1.0 is without that call on purpose, because
// this version only shows memories. There the call that later versions save
// with makes it, so that the next update has something to keep.
import { NOT_TESTED, RED, Stop } from '../desktop-canary/signed-use/words.mjs';

/** The Memory page shows the title or, below another title, this first line. */
export const MEMORY = 'The shop opens at seven.';
const TITLE = 'Opening hours';

function need(isDone, what, word = RED) {
  if (!isDone) throw new Stop(word, what);
}

async function studioNow(call) {
  const { status, value } = await call('GET', 'studio');
  need(
    status === 200 && value?.revision && Array.isArray(value.entries),
    'The memories cannot be read'
  );
  return value;
}

/** Exactly one is new, it is ours, and every other one is as before. */
export function onlyNew(before, after) {
  const old = new Map(before.map((entry) => [entry.id, JSON.stringify(entry)]));
  const added = after.filter(({ id }) => !old.has(id));
  const same = after.filter(
    (entry) => old.get(entry.id) === JSON.stringify(entry)
  );
  if (added.length !== 1 || same.length !== before.length) return null;
  const [{ id, kind, title, body }] = added;
  const isOurs = kind === 'memory' && title === TITLE && body === MEMORY;
  return isOurs && id ? id : null;
}

/**
 * Saves it and returns its number. The version decides how, never the answer:
 * a 1.0 that saves nothing is at fault, and so is a 1.1.0 that takes the call.
 */
export async function addMemory(call, { onlyShowsMemories }) {
  const { status, value } = await call('POST', 'mind/capture', {
    text: MEMORY,
    as: 'memory',
  });
  if (!onlyShowsMemories) {
    need(status === 200 && value?.memoryId, 'The memory was not saved');
    return value.memoryId;
  }
  need(
    status === 404 && value?.error === 'not_found',
    'This version takes a memory in the old way'
  );
  const { revision, entries } = await studioNow(call);
  const saved = await call('POST', 'studio/entries', {
    revision,
    kind: 'memory',
    title: TITLE,
    body: MEMORY,
  });
  need(saved.status === 200, 'The memory for the update', NOT_TESTED);
  const id = onlyNew(entries, (await studioNow(call)).entries);
  need(id, 'Not exactly this one memory was added');
  return id;
}
