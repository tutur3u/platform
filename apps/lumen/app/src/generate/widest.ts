import type { Given } from '../chat/given';

/** Whether a request sends everything that `base` does: each record, with at least as many of its facts and changes, and all connections. A cut list holds the ones of other records. */
export function sendsAll(base: Given, wider: Given) {
  const enough = (had: number | undefined, has: number | undefined) => has === undefined || (had !== undefined && has >= had);
  const sent = new Map(wider.records.map((record) => [record.id, record]));
  return wider.connections === undefined && base.named.every((id) => sent.has(id) || wider.named.includes(id)) && base.records.every((record) => {
    const now = sent.get(record.id);
    return now !== undefined && enough(record.facts, now.facts) && enough(record.changes, now.changes);
  });
}

/** The widest request that sends everything the plain one does, or the plain one. `chars` holds the sizes to try, the most first. */
export function widest<T extends { given: Given }>(chars: readonly number[], plain: T, wider: (chars: number) => T): T {
  for (const most of chars) {
    const next = wider(most);
    if (sendsAll(plain.given, next.given)) return next;
  }
  return plain;
}
