// How the check of the update reads what macOS and its own files say. Nothing
// here starts anything, so every rule has a test with made-up words.
import { once } from 'node:events';

export async function finishRecovery(child) {
  if (child.exitCode === null && child.signalCode === null) {
    child.ref();
    await once(child, 'exit');
  }
  return child.exitCode === 0 && child.signalCode === null;
}

export function offerState(answer) {
  if (answer === 'absent') return false;
  if (answer === 'offered') return true;
  return null;
}

// Tab loops between the two controls. A different opening focus is recorded
// before any input. Never send a second Tab unless the first reached Look again.
export function reachDownload(opening, tab, finding) {
  const link = 'Open its download page';
  const look = 'Look again';
  if (!opening) return false;
  if (opening !== look) finding(opening);
  if (opening === link) return true;
  const next = tab(opening);
  if (opening !== look && next === look) return tab(look) === link;
  return next === link;
}

/** The addresses that `lsof -Fn` names. */
export const listenersIn = (text) =>
  text
    .split('\n')
    .filter((line) => line.startsWith('n'))
    .map((line) => line.slice(1))
    .sort();
const HERE = ['127.0.0.1:443', '[::1]:443'];
/** Both names of this Mac answer, and no address that others can reach. */
export const isOnlyHere = (listeners) =>
  [...listeners].sort().join() === HERE.join();

/** How often this word is in the log of the feed. */
export const countIn = (log, word) =>
  log.split('\n').filter((line) => line === word).length;

/**
 * Takes back every step that was begun, each on its own. What fails keeps none
 * of the others from being taken back. Returns the names of what failed.
 */
export async function undo(begun, actions) {
  const failed = [];
  for (const [name, action] of Object.entries(actions)) {
    if (!begun.includes(name)) continue;
    try {
      await action();
    } catch {
      failed.push(name);
    }
  }
  return failed;
}

const LINE =
  /^\s*(\d+)\s+(\d+)\s+(\w{3}\s+\w{3}\s+\d+\s+[\d:]{8}\s+\d{4})\s+(.*)$/u;
/** `ps -o pid=,ppid=,lstart=,args=`, with its times in UTC. */
export const processesIn = (text) =>
  text
    .split('\n')
    .map((line) => line.match(LINE))
    .filter(Boolean)
    .map(([, pid, parent, started, args]) => ({
      pid: Number(pid),
      parent: Number(parent),
      started: Date.parse(`${started} UTC`),
      args,
    }));

/** A program with or without words behind it. */
export const isProgram = (args, program) =>
  args === program || args.startsWith(`${program} `);

function isUnder(processes, pid, root) {
  const parents = new Map(processes.map((one) => [one.pid, one.parent]));
  const seen = new Set();
  for (let at = pid; at > 1 && !seen.has(at); at = parents.get(at)) {
    if (at === root) return true;
    seen.add(at);
  }
  return false;
}

/**
 * Why the engine that wrote `note` is not the one of this start, or null. A
 * note can be left from before, and its port can belong to another program.
 * `runs` are the words behind the program, which differ between the engines.
 */
export function engineFault(
  note,
  processes,
  { program, app, since, runs = ' start --port ' }
) {
  const own = processes.find(({ pid }) => pid === note?.pid);
  if (!own) return 'The engine of the note does not run';
  if (!isProgram(own.args, program) || !own.args.includes(runs))
    return 'The note names another program';
  if (own.started < Math.floor(since / 1000) * 1000)
    return 'The engine is older than this start';
  // The first public version may not write a time. Its process has one.
  if (
    note.startedAt !== undefined &&
    (typeof note.startedAt !== 'string' ||
      !Number.isFinite(Date.parse(note.startedAt)) ||
      Math.abs(Date.parse(note.startedAt) - own.started) > 1000)
  )
    return 'The note names another time';
  if (!isUnder(processes, own.pid, app))
    return 'Another app started the engine';
  if (
    note.open !== false ||
    !Number.isInteger(note.port) ||
    !(note.port >= 1024 && note.port <= 65_535)
  )
    return 'The engine is not ready';
  return null;
}

/**
 * The saved keys of one service in `security dump-keychain`, which says no
 * secret: only the account and when it was made.
 */
export const keysIn = (dump, service) =>
  dump
    .split(/^keychain: /mu)
    .filter((item) => item.includes(`"svce"<blob>="${service}"`))
    .map((item) => {
      const account = item.match(/"acct"<blob>="([^"]+)"/u)?.[1];
      const made = item.match(/"cdat"<timedate>=(?:0x\w+\s+)?"([^"]+)"/u)?.[1];
      if (!account || !made) throw new Error('A saved key could not be read');
      return `${account} ${made}`;
    })
    .sort();
/** New keys may be there too, but none of the older ones may be gone. */
export const hasEvery = (before, now) =>
  before.length > 0 && before.every((key) => now.includes(key));
/** The same keys, none more and none less. */
export const isOnly = (wanted, now) => wanted.join('\n') === now.join('\n');
/** One key is gone, and every other one is the same as before. */
export const isOneLess = (before, now) =>
  now.length === before.length - 1 && now.every((key) => before.includes(key));

/** What a browser writes on a file that it has downloaded. */
export const markOfBrowser = (now, id) =>
  `0083;${Math.floor(now / 1000).toString(16)};Safari;${id.toUpperCase()}`;
/** What Finder does when a person drags the app there and presses Replace. */
export function copyScript(app) {
  if (/["\\]/u.test(app)) throw new Error('This path cannot be told Finder');
  const file = (path) => `(POSIX file "${path}" as alias)`;
  return `tell application "Finder" to duplicate ${file(app)} to ${file('/Applications')} with replacing`;
}

/**
 * The app in `ps -o pid=,args=` that runs from the read-only copy of macOS, or
 * null. Its helpers have longer paths.
 */
export function copyRunning(text, product) {
  for (const line of text.split('\n')) {
    const [, pid, program] = line.match(/^\s*(\d+)\s+(\/.*\S)\s*$/u) ?? [];
    if (
      program?.includes('/AppTranslocation/') &&
      /^\/[^/]+\/d\/(.+)$/u.exec(program.split('/AppTranslocation')[1])?.[1] ===
        `${product}.app/Contents/MacOS/${product}`
    )
      return { pid: Number(pid), program };
  }
  return null;
}

/** macOS keeps the line after the work, with a dash instead of its process. */
export const isInstallingIn = (list, id) =>
  list
    .split('\n')
    .some((line) => /^\d/u.test(line) && line.endsWith(`${id}.ShipIt`));

/** The addresses in a record of the type HTTPS, as `dig` writes it. */
export function hintsOf(text) {
  const hex = /\\# \d+ ([0-9A-F\s]+)/iu.exec(text)?.[1].replace(/\s/gu, '');
  if (!hex)
    return [...text.matchAll(/ipv[46]hint="?([^\s"]+)/gu)].flatMap(([, all]) =>
      all.split(',')
    );
  const data = Buffer.from(hex, 'hex');
  const found = [];
  // The priority, the name of the target, and then a key, a size and a value.
  let at = 2;
  while (data[at]) at += data[at] + 1;
  at += 1;
  while (at + 4 <= data.length) {
    const [key, size] = [data.readUInt16BE(at), data.readUInt16BE(at + 2)];
    const value = data.subarray(at + 4, at + 4 + size);
    const length = { 4: 4, 6: 16 }[key];
    for (let i = 0; length && i + length <= size; i += length) {
      const one = value.subarray(i, i + length);
      found.push(
        length === 4
          ? [...one].join('.')
          : one.toString('hex').match(/.{4}/gu).join(':')
      );
    }
    at += 4 + size;
  }
  return found;
}

/** Whether macOS knows an HTTPS record, as `dns-sd -Q` says it. */
export function recordIn(text) {
  const line = /^.+ Add .+$/mu.exec(text)?.[0];
  if (!line) return 'no answer';
  return line.includes('No Such Record') ? 'none' : 'there';
}

/** `pfctl -E` says a number, with which exactly this use of it ends. */
export const tokenIn = (text) => /^Token : (\d+)$/mu.exec(text)?.[1] ?? null;
