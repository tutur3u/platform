import { LumenError } from '../errors';

/** A key change of this process waited for another one whose keychain call has not answered. */
export const keyChangeRunning = () =>
  new LumenError(
    'key_change_running',
    503,
    'A key change is still running: the system keychain has not answered it yet. Other key changes wait until ' +
      'it finishes. If Lumen is stopped first, the next key change says how to go on. Nothing was changed.'
  );

/**
 * A save whose keychain write failed. The key saved before is kept; it is used at once
 * if the entry the failed write may have stored is gone (`cleared`), and otherwise once
 * the keychain confirms removing that entry.
 */
export const keyNotSaved = (cleared = true) =>
  new LumenError(
    'key_not_saved',
    503,
    cleared
      ? 'The key was NOT saved: the system keychain did not take it. The key saved before, if there was one, is ' +
          'kept and is still the one used. Try again.'
      : 'The key was NOT saved: the system keychain did not take it. The key saved before is kept, but no key is ' +
          'used until the system keychain confirms removing the entry this save may have left. Unlock the ' +
          'keychain and try again.'
  );

/** The data folder at the store's path is no longer the folder the store opened. */
export const dataFolderChanged = () =>
  new LumenError(
    'data_folder_changed',
    409,
    'The data folder was replaced or removed while Lumen was running, so no key was read or changed. Restart Lumen.'
  );

export const keychainUnavailable = () =>
  new LumenError('keychain_unavailable', 503, 'The system keychain could not be used. Nothing was saved to a file instead.');

/** The person pressed Deny, or closed the system's prompt. Nothing asks again until they use the provider again. */
export const keyDenied = () =>
  new LumenError(
    'key_denied',
    403,
    'The system was not allowed to give Lumen the saved key, so nothing was sent. Use the provider again, or press ' +
      'Try again, and choose Always Allow when the system asks.'
  );

/** Work nobody is waiting for needs a key it may not read by itself, or cannot read without a question. It never asks for one. */
export const keyWaiting = () =>
  new LumenError('key_waiting', 409, 'Background work waits until the saved key is allowed. Nothing was sent.');

/** The key was replaced, removed or switched between getting it and sending it. */
export const keyChanged = () =>
  new LumenError('key_changed', 409, 'The saved key changed just before it was used, so nothing was sent. Try again.');

/** Failures from before a request could be sent: they cost nothing, and only the key is in the way. */
const UNSENT = new Set(['key_denied', 'key_waiting', 'key_changed', 'key_unavailable', 'keychain_unavailable', 'key_removal_pending', 'own_key_unreadable']);
export const stoppedByKey = (code: string) => UNSENT.has(code);

/** What the project's own key is kept in cannot be read. No other key takes its place without a press of the person. */
export const ownKeyUnreadable = () =>
  new LumenError('own_key_unreadable', 409, 'The own key of this project cannot be read, so nothing was sent and no other key was used in its place.');

export const keychainOff = () =>
  new LumenError(
    'keychain_off',
    503,
    'The system keychain is turned off (LUMEN_KEYCHAIN=off). Keys are kept only in the key file.'
  );

export const isKeychainOff = (error: unknown) => error instanceof LumenError && error.code === 'keychain_off';

/**
 * Reads `LUMEN_KEYCHAIN`, the only place it is read. Exactly `off` turns the
 * system keychain off and only an unset variable leaves it on. Any other value
 * is refused, so a typo can never fall back to the real keychain.
 */
export function keychainMode(env: Record<string, string | undefined> = process.env): 'on' | 'off' {
  const value = env.LUMEN_KEYCHAIN;
  if (value === undefined) return 'on';
  if (value === 'off') return 'off';
  throw new LumenError(
    'invalid_keychain_setting',
    400,
    'LUMEN_KEYCHAIN must be exactly off, or not set. Nothing was changed.'
  );
}

/** A removal by provider name, refused while the deletion of another key of that provider waits. */
export const otherRemovalWaiting = () =>
  new LumenError(
    'key_removal_other',
    409,
    'The removal of another key of this provider is not finished, so nothing was removed. Name that key to finish it.'
  );

export function cleanValue(value: unknown) {
  const text = typeof value === 'string' ? value.trim() : '';
  // Printable ASCII only: the value goes into an HTTP header.
  if (!/^[\x21-\x7e]{8,512}$/.test(text)) {
    throw new LumenError('invalid_key', 400, 'That does not look like an API key');
  }
  return text;
}
