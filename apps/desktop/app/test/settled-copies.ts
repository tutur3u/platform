import type { CopyKey } from '../src/main/places/copy-key.ts';
import { LastCopy } from '../src/main/places/last-copy.ts';

const copies: LastCopy[] = [];
const nobody: CopyKey = {
  get: async () => null,
  set: async () => {},
  remove: async () => {},
  isHidden: async () => true,
};

/** A copy that `rest` knows. */
export function aCopy(...given: ConstructorParameters<typeof LastCopy>) {
  const copy = new LastCopy(...given);
  copies.push(copy);
  return copy;
}

/**
 * Some time passes, and every step that a copy has begun by then is done. A busy
 * Mac needs longer for the steps than any fixed time. Reading without a key
 * changes nothing and comes after the steps before it. One writing may take two
 * turns, because the folder leaves the backups between them.
 */
export async function rest(ms = 40): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
  for (let turn = 0; turn < 3; turn += 1) {
    for (const copy of copies) await copy.open(nobody, '');
    await new Promise((resolve) => setImmediate(resolve));
  }
}
