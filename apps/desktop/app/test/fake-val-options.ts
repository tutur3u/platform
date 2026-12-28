import { mkdirSync } from 'node:fs';
import type { personalOptions as real } from '../src/main/val/options.ts';
import { fakeCrypto } from './val-help.ts';

/** What the person types in the key window, in place of the one of the Canary. */
export const typed = { key: '' };

/** Stands in for `val/options.ts`, which gives Val to the packaged Canary only. */
export const personalOptions: typeof real = () => ({
  encryption: fakeCrypto('journey'),
  prepare: async (folder) => {
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    return true;
  },
  allowed: () => true,
  admit: async () => true,
  enter: async () => Buffer.from(typed.key),
});
