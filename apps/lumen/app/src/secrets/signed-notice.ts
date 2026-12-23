import type { Store } from '../db/store';
import { storageName } from './key-slots';
import type { SecretStore } from './store';

/**
 * Whether to say once, before the first key is read, that macOS may ask one more time for each
 * saved key. macOS ties its permission to the signature of the app, so this is for a version
 * that is signed in another way than the one before it.
 */
export const SIGNED_BUILD_NOTICE: boolean = false;

const SEEN = 'keys.signedNotice';

/** The one-time notice about a change of signature. Reads no key. */
export class SignedNotice {
  constructor(
    private readonly secrets: SecretStore, private readonly settings: Store,
    private readonly on = SIGNED_BUILD_NOTICE, private readonly mac = process.platform === 'darwin'
  ) {
    // Without a key saved before this build there is nothing macOS could ask for again.
    if (on && !this.saved()) this.seen();
  }

  private saved() {
    try {
      return this.secrets.backend === 'keychain' && this.secrets.keychainSetting === 'on'
        && this.secrets.definitions.some(({ name }) => this.secrets.slots.of(name).slots.some((slot) => this.secrets.recorded(storageName(name, slot.id))));
    } catch {
      return false;
    }
  }

  pending() {
    return this.on && this.mac && this.settings.getSetting(SEEN) !== 'seen' && this.saved();
  }

  seen() {
    if (this.settings.getSetting(SEEN) !== 'seen') this.settings.setSetting(SEEN, 'seen');
  }
}
