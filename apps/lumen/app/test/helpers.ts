import type { Fetch } from '../src/net/pinned-fetch';
import { mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { KeyGenerations } from '../src/secrets/generations';
import { homeId, type Keychain } from '../src/secrets/store';

const homes = new Set<string>();
const remove = (home: string) => { rmSync(home, { recursive: true, force: true, maxRetries: 3 }); homes.delete(home); };
const removeAll = () => { for (const home of homes) try { remove(home); } catch { /* A program that is still closing holds it. */ } };
process.on('exit', removeAll);

/** The test runner skips exit handlers, so the next run removes what an ended one left. */
function sweep() {
  for (const name of readdirSync(tmpdir())) {
    const pid = Number(/^lumen-test-(\d+)-/.exec(name)?.[1]);
    if (!pid || pid === process.pid) continue;
    try { process.kill(pid, 0); } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ESRCH') try { remove(join(tmpdir(), name)); } catch { /* Still held; the next run tries again. */ }
    }
  }
}
let swept = false;

/** A data folder for one test. A run that fails or stops early leaves none behind for long. */
export function temporaryHome() {
  if (!swept) { swept = true; sweep(); }
  if (!homes.size) for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    if (!process.listeners(signal).includes(stopped)) process.on(signal, stopped);
  }
  const home = mkdtempSync(join(tmpdir(), `lumen-test-${process.pid}-`));
  homes.add(home);
  return { home, cleanup: () => remove(home) };
}
function stopped() { process.exit(130); }

/** Stands in for the system keychain, which tests must never touch. */
export function memoryKeychain(): Keychain & { entries: Map<string, string> } {
  const entries = new Map<string, string>();
  return {
    entries,
    get: async ({ name }) => entries.get(name) ?? null,
    set: async ({ name, value }) => void entries.set(name, value),
    delete: async ({ name }) => entries.delete(name),
  };
}

/** A key-shaped value assembled at run time, so none is written in the repository. */
export function canaryKey(prefix: string[] = ['s', 'k-']) {
  const random = crypto.randomUUID().replaceAll('-', '');
  return `${prefix.join('')}canary-${random}`;
}

/**
 * The keychain account Lumen uses for key `name` of data folder `home`: the one of
 * its recorded generation. A key with none has no account; this one is never used.
 */
export const keychainAccount = (home: string, name: string) =>
  `${homeId(home)}:${name}:${new KeyGenerations(realpathSync.native(home)).get(name) ?? 'no-generation'}`;

/** A server at Ollama's address that has only the OpenAI-style chat, as a gateway does. */
export const withoutOllamaChat = (fetcher: Fetch): Fetch => async (input, init) => {
  const { pathname } = new URL(input instanceof Request ? input.url : input);
  return ['/api/show', '/api/ps', '/api/chat'].some((path) => pathname.endsWith(path)) ? new Response('404 page not found', { status: 404 }) : fetcher(input, init);
};
