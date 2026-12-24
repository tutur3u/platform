import { randomBytes } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { LumenError } from '../errors';
import { homeId, type Keychain, keychains, offKeychain } from '../secrets/keychain-access';
import { registerSecret } from '../secrets/redact';
import { keychainMode } from '../secrets/store-errors';
import { oneAtATime } from './one-at-a-time';

/** Apart from the keys of providers, so nothing that reads or removes those comes near this one. */
export const RECORDINGS_SERVICE = 'com.tutur3u.lumen.voice';

/**
 * The key for recorded speech. It is only ever in the Keychain and in memory: when the Keychain is off,
 * locked or refuses, there is no key, and then no sound is written.
 */
export class AudioKey {
  private readonly keychain: Keychain;
  private known?: Buffer;
  private asking?: Promise<Buffer | undefined>;

  constructor(private readonly home: string, keychain?: Keychain) {
    this.keychain = keychain ?? (keychainMode() === 'off' ? offKeychain : keychains.system());
  }

  private get entry() { return { service: RECORDINGS_SERVICE, name: `${homeId(this.home)}:recordings` }; }

  private async stored() {
    const value = await this.keychain.get(this.entry);
    if (value === null) return undefined;
    registerSecret(value);
    const key = Buffer.from(value, 'base64');
    // Something else stands there. It is never written over.
    if (key.length !== 32 || key.toString('base64') !== value) throw new LumenError('voice_key_unusable', 503);
    return key;
  }

  /** The key, or undefined when the Keychain has none. It throws when the Keychain does not answer. */
  find(): Promise<Buffer | undefined> {
    if (this.known) return Promise.resolve(this.known);
    return this.asking ??= this.stored().then((key) => this.known = key).finally(() => { this.asking = undefined; });
  }

  /**
   * For a project that is erased with all of its recordings. Names the key while the folder still has its name, and
   * takes it out of the Keychain once that is called. A key that stays, for example in a locked Keychain, opens nothing.
   */
  forget(): () => Promise<void> {
    const { entry } = this;
    return async () => { await this.keychain.delete(entry).catch(() => false); };
  }

  /** The key, made now when there is none. Another Lumen can be doing the same, so only one at a time does. */
  async make(): Promise<Buffer> {
    const found = await this.find();
    if (found) return found;
    return oneAtATime(join(realpathSync.native(this.home), 'voice-key.guard'), async () => {
      const other = await this.stored();
      if (other) return this.known = other;
      const value = randomBytes(32).toString('base64');
      registerSecret(value);
      await this.keychain.set({ ...this.entry, value });
      // What the Keychain gives back is what will open the files later.
      const saved = await this.stored();
      if (!saved) throw new LumenError('voice_key_unusable', 503);
      return this.known = saved;
    });
  }
}
