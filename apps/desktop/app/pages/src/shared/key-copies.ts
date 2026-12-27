import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Store } from '../db/store';
import { labeledKeys } from '../secrets/labeled-keys';
import type { SecretStore } from '../secrets/store';

/** For each provider, the project its key for all was copied from and the name that key has there. Never a key. */
const FROM = 'ai.keys.from';
type Copies = Record<string, { project: string; key: string }>;

/** What became of the key a removed one was copied from. A different one there is the project's own and stays. */
export interface CopyLeft { project: string; state: 'removed' | 'pending' | 'kept' }

/**
 * Choosing a project as the default copies its keys, so an older Lumen still finds them there. Removing the key for all
 * therefore removes the one it was copied from as well, as long as both are the same key.
 */
export class KeyCopies {
  constructor(private readonly first: Store, private readonly home: string, private readonly open: (folder: string) => SecretStore) {}

  private read(): Copies {
    try { return JSON.parse(this.first.getSetting(FROM) ?? '{}') as Copies; } catch { return {}; }
  }
  private write(copies: Copies) { this.first.setSetting(FROM, Object.keys(copies).length ? JSON.stringify(copies) : null); }

  note(provider: string, project: string, key: string) { this.write({ ...this.read(), [provider]: { project, key } }); }

  forget(provider: string) { const { [provider]: _gone, ...others } = this.read(); this.write(others); }

  /** Whether the key for all is still the one that was copied. Read from stores of their own, so nothing here counts as a use of the key. */
  async same(provider: string) {
    const from = this.read()[provider];
    if (!from) return false;
    const [shared, there] = [this.open(this.home), this.open(join(this.home, 'projects', from.project))];
    const key = shared.inUse(provider);
    const value = key && await shared.getStored(key);
    return Boolean(value) && value === await there.getStored(from.key);
  }

  /** Before the key `name` of `shared` is removed: whether the project it came from has the same one. The answer removes that. */
  async before(shared: SecretStore, name: string): Promise<(() => Promise<CopyLeft | undefined>) | undefined> {
    const owner = shared.slots.owner(name);
    const from = owner && this.read()[owner.provider];
    if (!from) return;
    const row = this.first.db.query('SELECT name FROM local_projects WHERE id = ?').get(from.project) as { name: string } | null;
    const folder = join(this.home, 'projects', from.project);
    if (!row || !existsSync(folder)) return;
    const there = this.open(folder);
    const read = (store: SecretStore, key: string) => store.getStored(key).catch(() => null);
    const value = await read(there, from.key);
    const same = value !== null && value === await read(shared, name);
    return async () => {
      const place = there.slots.owner(from.key);
      const state = async (): Promise<CopyLeft['state'] | undefined> => {
        // One that could not be read is not known to be the same, so it stays and is named.
        if (!same || !place) return await there.hasStored(from.key) ? 'kept' : undefined;
        try { return (await labeledKeys.remove(there, place.provider, place.id)).keychainChecked ? 'removed' : 'pending'; } catch { return 'kept'; }
      };
      const left = await state();
      this.forget(owner.provider);
      return left && { project: row.name, state: left };
    };
  }
}
