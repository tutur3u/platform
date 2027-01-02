// Saves a made-up key in the engine of a signed app, finds it again after a new
// start, removes it and proves that it is gone, also after one more start. The checks of Nightly and Canary share this. An answer that is
// missing, empty or unclear is red. The engine never gives a key back, so the
// same key means the same number and the same entry in the keychain. An entry is
// written once: each save, also of the same key, makes another one.
// A key is made up here, goes to the engine and is in nothing else: no error, no
// log, no file and no answer. Every error is a fixed sentence.
import { randomUUID } from 'node:crypto';
import { call, codeOf, readKey, saveKey } from './lumen-use.mjs';
import { NOT_TESTED, RED, Stop } from '../desktop-canary/signed-use/words.mjs';

/** Under this name the engine keeps keys. */
const SERVICE = 'com.tutur3u.lumen';
/** One service for the older version's key, and one for the newer's. */
export const OLDER_KEY = 'openai';
export const NEWER_KEY = 'anthropic';

const need = (isDone, what, word = RED) => {
  if (!isDone) throw new Stop(word, what);
};
/** A number and a word of the engine's own. Anything else is not repeated. */
export const plain = (code) =>
  /^\d{3}(?: [a-z_]{1,40})?$/u.test(code) ? code : 'an unclear answer';

/** What the engine says when it has no key. */
const MISSING = /^4\d\d key_missing$/u;

/**
 * The saved keys in `security dump-keychain`. Without `-d` it reads no secret and
 * macOS asks nobody: only the account of each, and when it was made.
 */
export function entriesIn(dump) {
  return dump
    .split(/^keychain: /mu)
    .filter((item) => item.includes(`"svce"<blob>="${SERVICE}"`))
    .map((item) => {
      const account = /"acct"<blob>="([^"]+)"/u.exec(item)?.[1];
      const made = /"cdat"<timedate>=(?:0x\w+\s+)?"([^"]+)"/u.exec(item)?.[1];
      need(account && made, 'A saved key cannot be read in the keychain');
      return `${account} ${made}`;
    });
}
/** The account names the folder, the key and this one save. */
const isOf = (provider) => (entry) =>
  new RegExp(`^[^:]+:${provider}(?:\\.[^:]+)?:`, 'u').test(entry);

/**
 * `security` runs that command and returns what it says. `keychain` is the one
 * that was made for this run.
 */
export function createKeyCheck({
  keychain,
  security,
  env = process.env,
  platform = process.platform,
}) {
  const ran = [];

  /** Only a hosted Mac whose one keychain is ours, so never a person's. */
  function assertOwn() {
    const isHosted =
      env.GITHUB_ACTIONS === 'true' &&
      env.RUNNER_ENVIRONMENT === 'github-hosted' &&
      platform === 'darwin';
    need(isHosted, 'Keys are saved on hosted Macs only', NOT_TESTED);
    for (const which of ['default-keychain', 'list-keychains']) {
      const paths = security(which, '-d', 'user').match(/"[^"]+"/gu);
      const isOurs = paths?.length === 1 && paths[0] === `"${keychain}"`;
      need(isOurs, 'Another keychain than that of this run', NOT_TESTED);
    }
  }
  const entries = () => entriesIn(security('dump-keychain', keychain));

  /** What the engine says about its keys, whole or not at all. */
  async function state(session, provider) {
    const { status, value } = await call(session, 'GET', 'keys');
    const found = value?.providers?.find(({ name }) => name === provider);
    need(
      status === 200 && found && Array.isArray(found.slots),
      'The engine does not say which keys it has'
    );
    const isSet = found.slots.some(
      ({ id, set }) => id === found.active && set === true
    );
    const slots = found.slots.map(({ id }) => id);
    return { store: value.store, slot: found.active, slots, isSet };
  }
  /** Neither the engine nor the keychain has this key, or another of its service. */
  async function assertNone(session, { provider, slot }) {
    const now = await state(session, provider);
    need(!now.isSet && now.slot !== slot, 'The removed key is still in use');
    need(now.store === 'keychain', 'The keys are in another place');
    need(!now.slots.includes(slot), 'The removed key is still in the list');
    need(
      !entries().some(isOf(provider)),
      'The removed key is still in the keychain'
    );
    const read = plain(await readKey(session, provider));
    need(MISSING.test(read), `The removed key still answers: ${read}`);
  }
  async function guarded(action) {
    try {
      return await action();
    } catch (error) {
      if (error instanceof Stop) throw error;
      // What a request or a command said could hold anything.
      throw new Stop(RED, 'The engine or the keychain gave no answer');
    }
  }

  return {
    /** Before the first start of an app: nobody has saved a key here. */
    assertFresh: () => {
      assertOwn();
      need(!entries().length, 'There is a saved key already', NOT_TESTED);
    },
    /** Returns what `find` needs. Nothing of it is a secret. */
    save: (session, provider) =>
      guarded(async () => {
        assertOwn();
        need(Number.isSafeInteger(session.pid), 'Which engine is not known');
        // So a key that is found later can only be this one.
        const before = await state(session, provider);
        need(!before.isSet, 'The engine has a key before one was saved');
        const none = plain(await readKey(session, provider));
        need(MISSING.test(none), `Without a key, the engine says: ${none}`);
        const old = entries();
        need(!old.some(isOf(provider)), 'The keychain has such a key already');
        const saved = plain(
          await saveKey(session, `sk-made-up-${randomUUID()}`, provider)
        );
        need(saved === '200', `The key was not saved: ${saved}`);
        const { store, slot, isSet } = await state(session, provider);
        need(isSet && slot, 'The engine does not use the saved key');
        need(store === 'keychain', 'The key is in another place');
        const added = entries().filter((entry) => !old.includes(entry));
        need(
          added.length === 1 && isOf(provider)(added[0]),
          'The keychain does not have exactly this one key more'
        );
        ran.push(`save ${provider}`);
        return { provider, slot, entry: added[0], pid: session.pid };
      }),
    /** After a new start, and only then. */
    find: (session, kept) =>
      guarded(async () => {
        assertOwn();
        need(kept?.entry, 'No key was saved before');
        const { provider } = kept;
        need(
          Number.isSafeInteger(session.pid) && session.pid !== kept.pid,
          'It is the same engine as when the key was saved'
        );
        const { store, slot, isSet } = await state(session, provider);
        need(isSet, 'The saved key is not found');
        need(store === 'keychain', 'The key is in another place');
        need(slot === kept.slot, 'Another key is in use');
        const now = entries().filter(isOf(provider));
        need(
          now.length === 1 && now[0] === kept.entry,
          'The keychain has another key than the saved one'
        );
        // The engine has it in memory only after it has read it from there.
        const read = plain(await readKey(session, provider));
        need(read === '200', `The saved key cannot be read: ${read}`);
        ran.push(`find ${provider}`);
      }),
    /** Removes it as the app does. Returns what `gone` needs. */
    remove: (session, kept) =>
      guarded(async () => {
        assertOwn();
        need(kept?.entry, 'No key was saved before');
        const { provider, slot } = kept;
        need(Number.isSafeInteger(session.pid), 'Which engine is not known');
        // Otherwise it would be gone without having been removed.
        const before = await state(session, provider);
        need(before.isSet && before.slot === slot, 'There is no key to remove');
        need(entries().includes(kept.entry), 'There is no key to remove');
        const path = `keys/${provider}/slots/${slot}`;
        const answer = await call(session, 'DELETE', path);
        const code = plain(codeOf(answer));
        need(code === '200', `The key was not removed: ${code}`);
        // The engine also answers while a removal waits for the keychain.
        const { keychainChecked, removal, removed } = answer.value ?? {};
        need(
          keychainChecked === true && !removal && removed !== false,
          'The engine does not confirm that the key is removed'
        );
        await assertNone(session, kept);
        ran.push(`remove ${provider}`);
        return { provider, slot, removedBy: session.pid };
      }),
    /** After one more start, and only then. */
    gone: (session, removed) =>
      guarded(async () => {
        assertOwn();
        need(Number.isSafeInteger(removed?.removedBy), 'No key was removed');
        need(
          Number.isSafeInteger(session.pid) &&
            session.pid !== removed.removedBy,
          'It is the same engine as when the key was removed'
        );
        await assertNone(session, removed);
        ran.push(`gone ${removed.provider}`);
      }),
    /** A look that was left out is as red as one that failed. */
    assertRan(...expected) {
      need(
        expected.length > 0 && ran.join() === expected.join(),
        'Not every look at the keys was done'
      );
    },
  };
}
