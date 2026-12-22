import { LumenError } from './errors';
import { CLEAR_PENDING, KEYCHAIN_SERVICE, REMOVAL_ID } from './secrets/pending-removals';
import { DEFAULT_SLOT, SLOT_ID, storageName } from './secrets/key-slots';
import { labeledKeys } from './secrets/labeled-keys';
import type { Removed, SecretStore } from './secrets/store';

const USAGE = `Usage:
  bun run lumen keys                            show which keys are set
  bun run lumen keys set <name>                 type the key at a hidden prompt
  bun run lumen keys set <name> --stdin         read the key from standard input
  bun run lumen keys set <name> --from-env VAR  read the key from an environment variable
  bun run lumen keys delete <name> [<key>]      remove the key in use, or the saved key with
                                                that id or label (--id <id>: by id only)
  bun run lumen keys delete <name> --id <id> --removal <removal id>
                                                finish that one waiting removal, and nothing
                                                else
  bun run lumen keys store <keychain|file>      where keys are kept
  bun run lumen keys show <name> <key>          print one saved key in this terminal, after
                                                you confirm; <key> is its id or label, or
                                                --id <id>
  bun run lumen keys clear-pending <name> --removal <id> --yes-no-keychain-copy
                                                end the removal with that id (shown by
                                                \`keys\`) that the keychain could not finish,
                                                when the keychain holds no copy of that key

A key is never typed as part of a command, so it stays out of your shell history.`;

const MAX_PIPED_BYTES = 4096;

/** Where to look when no waiting removal is known: the status, and no command. */
const CHECK_STATUS = 'Check the current status with: bun run lumen keys';

/**
 * What a removal the keychain has not confirmed says in place of its own message, which names a
 * generic recovery command: only guidance the record of removals supports follows it.
 */
const STILL_PENDING = 'The keychain has not confirmed removing this key, so it is not used until it does.';

/** In place of that message when no waiting deletion is known: nothing is said about any key. */
const NOT_CONFIRMED = 'The keychain did not confirm the removal.';

/** A waiting cleanup of an earlier entry of a key, not a removal of the key: no command is offered. */
const CLEANUP_PENDING =
  'Cleanup of an earlier entry is pending. The current key was not removed. Unlock the keychain and check ' +
  'the key status before deciding whether to delete it.';

/** Reads a key from a pipe, without taking in whatever else might be piped. */
async function readPiped() {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of Bun.stdin.stream()) {
    size += chunk.length;
    if (size > MAX_PIPED_BYTES) throw new LumenError('invalid_key', 400, 'That input is too long to be an API key');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function hiddenPrompt(label: string) {
  const input = process.stdin;
  if (!input.isTTY) {
    throw new LumenError('usage', 400, 'No terminal to prompt in. Use --stdin or --from-env VAR.');
  }
  process.stderr.write(label);
  input.setRawMode(true);
  input.resume();
  input.setEncoding('utf8');
  return new Promise<string>((resolve, reject) => {
    let value = '';
    const finish = () => {
      input.off('data', onData);
      input.setRawMode(false);
      input.pause();
      process.stderr.write('\n');
    };
    const onData = (chunk: string) => {
      for (const character of chunk) {
        if (character === '\r' || character === '\n') {
          finish();
          return resolve(value);
        }
        if (character === '\u0003') {
          finish();
          return reject(new LumenError('cancelled', 400, 'Cancelled'));
        }
        if (character === '\u007f' || character === '\b') value = value.slice(0, -1);
        else value += character;
      }
    };
    input.on('data', onData);
  });
}

/** The terminal `keys show` prints in: only a terminal on both ends, a hidden prompt, standard error. */
export interface ShowTerminal {
  isTerminal(): boolean;
  ask(label: string): Promise<string>;
  write(text: string): void;
}

const terminal: ShowTerminal = {
  isTerminal: () => Boolean(process.stdin.isTTY && process.stderr.isTTY),
  ask: hiddenPrompt,
  write: (text) => void process.stderr.write(text),
};

export async function keysCommand(secrets: SecretStore, args: string[], io: ShowTerminal = terminal) {
  const [action = 'list', name, ...rest] = args;
  const names = secrets.definitions.map((item) => item.name).join(', ');
  // Only a configured name, and an id read from the record of removals, are put in
  // the command to run. Typed text may be a pasted key, even one shaped like an id,
  // so `<name>` or `<id>` stays as it is.
  /** Whether `given` is the storage name of a recorded added key, never typed text that is not one. */
  const recordedKey = (given: string) => {
    try {
      return secrets.slots.owner(given) !== null;
    } catch {
      return false;
    }
  };
  const clearPendingFor = (given: string, recordedId?: string) => {
    let command = CLEAR_PENDING;
    if (secrets.definitions.some((item) => item.name === given) || recordedKey(given)) command = command.replace('<name>', given);
    if (recordedId !== undefined) command = command.replace('<id>', recordedId);
    return command;
  };

  /**
   * What to do about the removal of stored key `stored`. A deletion whose id this command was
   * given, or one that still waits, is retried by its key and that id: the retry finishes that
   * one removal and nothing else, even after the key was saved again. The cleanup of an earlier
   * entry is not a deletion and gets no command. With nothing known to wait, only the status
   * is pointed to.
   */
  const finishFor = (stored: string, recordedId?: string) => {
    const waiting = recordedId ? undefined : secrets.removals()?.get(stored);
    const id = recordedId ?? waiting?.id;
    const kind = recordedId ? 'deletion' : waiting ? secrets.waitingKind(stored, id) : null;
    if (kind === 'retired' || kind === 'restore') return CLEANUP_PENDING;
    if (!id || kind !== 'deletion') return CHECK_STATUS;
    const provider = secrets.definitions.some((item) => item.name === stored);
    const dot = stored.lastIndexOf('.');
    const [owner, slot] = provider ? [stored, DEFAULT_SLOT] : [stored.slice(0, dot), stored.slice(dot + 1)];
    return `Once the keychain is unlocked, run: bun run lumen keys delete ${owner} --id ${slot} --removal ${id}. If this computer has no keychain copy of the key, run: ${clearPendingFor(stored, id)}`;
  };
  /** `<key>`, an id or label; `--id <id>`, an id only; or that with `--removal <id>`. */
  const selector = (given: string[]) => {
    const [first, id, flag, removal] = given;
    if (given.length === 1 && !first?.startsWith('--')) return { wanted: first as string, exact: false };
    if (first !== '--id' || id === undefined) return null;
    if (given.length === 2) return { wanted: id, exact: true };
    return given.length === 4 && flag === '--removal' ? { wanted: id, exact: true, removal } : null;
  };

  if (action === 'list' && !name) {
    const status = await secrets.status();
    console.log(`Keys are kept in the ${status.store === 'file' ? 'key file' : 'system keychain'}.`);
    console.log(`This data folder's keychain id: ${status.homeId}`);
    if (status.keychain === 'off') console.log('The system keychain is turned off (LUMEN_KEYCHAIN=off).');
    else if (!status.available) console.log('The system keychain cannot be used right now.');
    for (const key of status.keys) {
      const where = key.otherFolder ? `, started at another location of this folder, keychain id ${key.otherFolder}` : '';
      const removal = key.removal ? ` (removal ${key.removal}${where})` : '';
      console.log(`  ${key.name.padEnd(12)} ${key.pending ? `removal not finished${removal}` : key.set ? 'set' : 'not set'}`);
    }
    if (status.slots === 'damaged') {
      console.log('The list of saved keys (key-slots.json) is damaged, so no AI key is used and none can be chosen or changed.');
      console.log('Restore it from a backup, or remove it to go back to each provider\'s Default key.');
    }
    for (const provider of status.providers) {
      const added = provider.slots.filter((slot) => slot.id !== 'default');
      if (!added.length && provider.active === 'default') continue;
      // One key per provider is in use, for every call to it: Generate, Ask, Chat and model discovery.
      console.log(`  ${provider.name}: ${provider.active ? `key in use for every call: ${provider.active}` : 'no key in use'}`);
      for (const slot of provider.slots) {
        if (slot.id === 'default' && !slot.set && !slot.pending) continue;
        const state = slot.pending ? `removal not finished${slot.removal ? ` (removal ${slot.removal})` : ''}` : slot.set ? 'set' : 'not set';
        console.log(`    ${slot.id.padEnd(10)} ${state.padEnd(22)} ${slot.label || 'Default'}`);
        if (slot.pending && slot.removal && slot.id !== 'default') {
          console.log(`      if the keychain holds no copy of it: ${clearPendingFor(slot.name, slot.removal)}`);
        }
      }
    }
    return;
  }
  const chosen = selector(rest);
  if (action === 'show' && name && chosen && chosen.removal === undefined) {
    await showKey(secrets, name, chosen.wanted, chosen.exact, io);
    return;
  }
  if (action === 'delete' && name && chosen?.removal !== undefined) {
    await retryDeletion(secrets, name, chosen.wanted, chosen.removal, finishFor);
    return;
  }
  if (action === 'store' && (name === 'file' || name === 'keychain') && !rest.length) {
    if (name === 'file') await secrets.useFile();
    else await secrets.useKeychain();
    console.log(
      name === 'file'
        ? 'Keys will be kept in a file that only your user account can read.'
        : 'Keys will be kept in the system keychain. Any key file was deleted.'
    );
    return;
  }
  if (action === 'delete' && name && (!rest.length || chosen)) {
    // A saved key the command names, or else the key in use.
    const named = chosen ? findSlot(secrets, name, chosen.wanted, chosen.exact) : null;
    const provider = secrets.definitions.some((item) => item.name === name);
    const active = !named && provider ? secrets.slots.of(name).active : null;
    const target = named ? storageName(name, named.id) : provider ? active && storageName(name, active) : name;
    let result: Removed;
    try {
      result = named ? await labeledKeys.remove(secrets, name, named.id) : await secrets.delete(name);
    } catch (error) {
      if (!(error instanceof LumenError)) throw error;
      // A removal that began and now waits is named exactly, with how to finish it.
      if (error.code !== 'key_removal_other') {
        const hint = target ? finishFor(target) : CHECK_STATUS;
        // A waiting removal's own message names a generic recovery command, so it is replaced by
        // what the record supports; for the cleanup of an earlier entry, that is the cleanup
        // alone. Any other failure keeps its own reason, followed by the same guidance.
        if (error.code === 'key_removal_pending') {
          const detail = hint === CLEANUP_PENDING ? hint : `${hint === CHECK_STATUS ? NOT_CONFIRMED : STILL_PENDING} ${hint}`;
          throw new LumenError(error.code, error.status, detail);
        }
        if (hint === CHECK_STATUS) throw error;
        throw new LumenError(error.code, error.status, `${error.detail ?? error.message} ${hint}`);
      }
      // Each waiting deletion, by the exact key it began on; none is finished on another's behalf.
      const lines = secrets.waitingDeletions(name).map((stored) => `  ${finishFor(stored)}`);
      throw new LumenError('key_removal_other', 409, `The removal of another ${name} key is not finished, so nothing was removed. Finish it first:\n${lines.join('\n')}`);
    }
    if (result.removed === false) {
      console.log(
        target
          ? 'No key was saved there, so nothing was removed.'
          : `No ${name} key is in use, so nothing was removed. To remove a saved key, name it: bun run lumen keys delete ${name} <key>`
      );
      return;
    }
    console.log(
      result.keychainChecked
        ? 'Key deleted.'
        : `The keychain has not confirmed removing the key, so it is not used until it does. ${finishFor(target as string, result.removal)}`
    );
    return;
  }
  if (action === 'clear-pending' && name) {
    const [flag, id, confirmation] = rest;
    if (rest.length !== 3 || flag !== '--removal' || !REMOVAL_ID.test(id ?? '') || confirmation !== '--yes-no-keychain-copy') {
      throw new LumenError(
        'usage',
        400,
        'This ends one removal without the keychain, which keeps any copy of the key it holds (unused) until ' +
          'you delete it, so confirm there is none, for the removal id shown by `bun run lumen keys`: ' +
          clearPendingFor(name)
      );
    }
    const { keptAccount, otherLocation } = await secrets.clearPendingRemoval(name, id as string);
    console.log('Removal ended. The key can be set again.');
    // The entry is always named: a keychain that does hold it keeps that key until it is deleted.
    console.log(
      `${otherLocation ? 'The keychain entry of the location the removal was started at' : 'The keychain entry this removal was deleting'} ` +
        `was NOT deleted: service ${KEYCHAIN_SERVICE}, account ${keptAccount}.`
    );
    // Only an account that names the removed key's generation is known to hold that key alone: no later
    // key is ever saved under it. An account without one may hold a key saved since, so it is never offered.
    if (keptAccount.split(':').length === 3) {
      console.log(
        'It holds only the key this removal was removing, and no later key is ever saved under it, so if the ' +
          `keychain holds it, it can be deleted with your system's keychain tool (on macOS: security ` +
          `delete-generic-password -s ${KEYCHAIN_SERVICE} -a ${keptAccount}).`
      );
    }
    return;
  }
  if (action === 'set' && name) {
    // Checked before prompting, so a key pasted where the name goes is never printed.
    if (!secrets.definitions.some((item) => item.name === name)) {
      throw new LumenError('usage', 400, `Unknown key name. Use one of: ${names}`);
    }
    let value: string;
    if (!rest.length) value = await hiddenPrompt(`Paste the ${name} key (input is hidden): `);
    else if (rest.length === 1 && rest[0] === '--stdin') value = await readPiped();
    else if (rest.length === 2 && rest[0] === '--from-env') value = process.env[rest[1] as string] ?? '';
    // The extra text is not echoed: it is probably the key itself.
    else throw new LumenError('usage', 400, `Never put a key in the command.\n\n${USAGE}`);
    await secrets.set(name, value);
    console.log('Key saved.');
    return;
  }
  throw new LumenError('usage', 400, `${USAGE}\n\nKey names: ${names}`);
}

/**
 * The one saved key of `provider` whose id is `wanted`, or with `exact` unset, whose id or
 * label is. Text that matches one key's id and another's label names neither: it is refused,
 * with the ids to choose from. Typed text is never echoed back.
 */
function findSlot(secrets: SecretStore, provider: string, wanted: string, exact = false) {
  const definition = secrets.definitions.find((item) => item.name === provider);
  if (!definition) throw new LumenError('usage', 400, 'Unknown key name.');
  const folded = wanted.toLocaleLowerCase();
  const label = (item: { id: string; label: string }) => (item.label || (item.id === DEFAULT_SLOT ? 'Default' : ''));
  const matches = secrets.slots
    .of(provider)
    .slots.filter((item) => item.id === wanted || (!exact && label(item).toLocaleLowerCase() === folded));
  if (matches.length > 1) {
    const ids = matches.map((item) => item.id).join(', ');
    throw new LumenError('usage', 400, `That names more than one saved ${definition.label} key (ids ${ids}). Name one by its id: --id <id>.`);
  }
  const slot = matches[0];
  if (!slot) throw new LumenError('usage', 400, `No saved ${definition.label} key has that ${exact ? 'id' : 'id or label'}.`);
  return slot;
}

/**
 * Finishes waiting removal `removal` of the saved key `id` of `provider`, and nothing else. A
 * removal finished already changes nothing; another one waiting is left as it is. The key is
 * named by id even after it left the list, so the command works as long as it is shown.
 */
async function retryDeletion(
  secrets: SecretStore,
  provider: string,
  id: string,
  removal: string,
  finishFor: (stored: string, removal?: string) => string
) {
  if (!secrets.definitions.some((item) => item.name === provider) || !(id === DEFAULT_SLOT || SLOT_ID.test(id)) || !REMOVAL_ID.test(removal)) {
    throw new LumenError('usage', 400, `Use the command \`bun run lumen keys\` shows: bun run lumen keys delete <name> --id <id> --removal <removal id>`);
  }
  const stored = storageName(provider, id);
  let finished: boolean;
  try {
    ({ finished } = await secrets.retryDeletion(stored, removal));
  } catch (error) {
    // A refusal, or another removal waiting, is reported as it is; this one still waiting is named again.
    if (!(error instanceof LumenError) || error.code === 'removal_changed') throw error;
    // One read of the record. The retry can fail before the store has checked what the id
    // names (a busy lock), so guidance follows only a waiting deletion with this very id, and
    // names that id.
    const kind = secrets.waitingKind(stored, removal);
    const matches = kind === 'deletion';
    if (error.code === 'key_removal_pending') {
      // The cleanup of an earlier entry with this id is reported alone, with no command.
      const cleanup = kind === 'retired' || kind === 'restore';
      const detail = cleanup ? CLEANUP_PENDING : matches ? `${STILL_PENDING} ${finishFor(stored, removal)}` : `${NOT_CONFIRMED} ${CHECK_STATUS}`;
      throw new LumenError(error.code, error.status, detail);
    }
    if (!matches) throw error;
    throw new LumenError(error.code, error.status, `${error.detail ?? error.message} ${finishFor(stored, removal)}`);
  }
  console.log(finished ? 'Key deleted.' : 'That removal is already finished. Nothing was changed.');
}

/**
 * Prints one saved key in the owner's terminal after they type `show`. Only a terminal is
 * accepted on both ends, so a key is never written to a pipe or a file. A key from an
 * environment variable is never stored, so it is never shown here.
 */
async function showKey(secrets: SecretStore, provider: string, wanted: string, exact: boolean, io: ShowTerminal) {
  const definition = secrets.definitions.find((item) => item.name === provider);
  if (!definition) throw new LumenError('usage', 400, 'Unknown key name.');
  const slot = findSlot(secrets, provider, wanted, exact);
  if (!io.isTerminal()) {
    throw new LumenError('usage', 400, 'A key is shown only in a terminal, never to a pipe or a file.');
  }
  const stored = storageName(provider, slot.id);
  // From records only: neither the keychain nor the key file is read before `show` is typed.
  if (!secrets.savedOnRecord(stored)) throw new LumenError('key_not_set', 409, 'That key is not saved.');
  const label = slot.label || 'Default';
  const answer = await io.ask(`Type show to print the ${definition.label} key "${label}" here: `);
  if (answer.trim() !== 'show') throw new LumenError('cancelled', 400, 'Cancelled. Nothing was shown.');
  const value = await secrets.getStored(stored);
  if (!value) throw new LumenError('key_not_set', 409, 'That key is not saved.');
  io.write(`${value}\n`);
  io.write("It stays in this terminal's scrollback until you clear it there.\n");
}
