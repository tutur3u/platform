import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { type LayoutScope, layoutTable } from '../src/main/home/layout.ts';
import type { Page } from '../src/main/pages/bridge.ts';

export const yes = () => true;
export const chosen = [{ id: 'tasks', wide: true }];
export const first = { person: 'A', workspace: 'W', session: 'S' };
/** A folder of its own, keys that only remember, and one Home that can turn to another. */
export function setup(t: TestContext) {
  const folder = mkdtempSync(join(tmpdir(), 'home-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  // A stand-in for the Keychain. Only the fake has the mapping, never the file.
  const secrets = new Map<string, string>();
  const keys = {
    async encryptStringAsync(text: string) {
      const token = String(secrets.size + 1);
      secrets.set(token, text);
      return Buffer.from(token);
    },
    async decryptStringAsync(token: Buffer) {
      const result = secrets.get(token.toString());
      if (!result) throw new Error('Locked');
      return { result };
    },
  };
  let scope: LayoutScope | null = first;
  const open = () => layoutTable(folder, keys, () => scope);
  let table = open();
  const ask = (name: string, data: object = {}, current = yes) =>
    table.run(name, { session: scope?.session, ...data }, current, {} as Page);
  return {
    folder,
    keys,
    secrets,
    ask,
    switchTo(next: LayoutScope | null) {
      scope = next;
    },
    reopen() {
      table = open();
    },
    read: () => ask('home.layout'),
    save: (revision = 'new', layout: unknown = chosen) =>
      ask('home.customize', { revision, layout }),
  };
}
