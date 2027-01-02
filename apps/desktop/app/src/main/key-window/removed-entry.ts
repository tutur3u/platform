import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { hasEntry } from './default-keychain.ts';

/** The engine keeps every key under this service. */
const SERVICE = 'com.tutur3u.lumen';

/** The engine's own record of names. Nothing in it is a key. */
function record(data: string, name: string): any {
  try {
    return JSON.parse(readFileSync(join(data, name), 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

/**
 * The entries of the keychain that hold this key, as the engine has named them.
 * Throws when its records can't be read.
 */
export function entriesOf(
  folder: string,
  provider: string,
  id: string
): string[] {
  const data = realpathSync.native(join(folder, 'data'));
  const home = createHash('sha256').update(data).digest('hex').slice(0, 16);
  const name = id === 'default' ? provider : `${provider}.${id}`;
  const generation = record(data, 'key-generations.json')?.generations[name];
  const waiting = (record(data, 'key-removals.json')?.removals ?? []).find(
    (one: { name: unknown }) => one.name === name
  );
  const found = new Set<string>();
  if (generation) found.add(`${home}:${name}:${generation}`);
  if (waiting) found.add(String(waiting.account));
  return [...found];
}

type Look = (service: string, account: string) => Promise<boolean | null>;

/**
 * Looks at a key before it is removed, and answers with a way to ask afterwards
 * whether its entries are gone. A keychain that is damaged or is another one
 * doesn't have them either. So only an entry that was there before and isn't
 * there any more counts as removed, and everything unclear is a no.
 */
export async function watchRemoval(
  folder: string,
  provider: string,
  id: string,
  look: Look = hasEntry,
  platform = process.platform
): Promise<() => Promise<boolean>> {
  // Elsewhere the engine's own answer is all there is.
  if (platform !== 'darwin') return async () => true;
  let entries: string[];
  try {
    entries = entriesOf(folder, provider, id);
  } catch {
    return async () => false;
  }
  const are = async (there: boolean) => {
    for (const entry of entries)
      if ((await look(SERVICE, entry)) !== there) return false;
    return true;
  };
  const wereThere = entries.length > 0 && (await are(true));
  return async () => wereThere && (await are(false));
}
