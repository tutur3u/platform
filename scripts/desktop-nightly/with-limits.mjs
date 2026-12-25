// Usage: with-limits.mjs SCRIPT ARGS...
// Runs a check and ends it when one of its parts takes too long, also while the
// check itself is blocked and could not. A part begins with the line "PART name
// seconds". The log gets its start, its end and the free space, and all that the
// check says. A check that does not reach "PASS end" counts as failed.
import { spawn } from 'node:child_process';
import { statfs } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';

/** Until the check names its first part. */
const FIRST_SECONDS = 180;
const place = join(homedir(), 'Library/Application Support');
/** On the disk with the data. It never holds anything up either. */
async function freeSpace() {
  const space = await Promise.race([
    statfs(place).catch(() => null),
    sleep(5000, null, { ref: false }),
  ]);
  if (!space) return 'unknown';
  return `${((space.bavail * space.bsize) / 1e9).toFixed(1)} GB`;
}

// A group of its own, so that its helpers end with it.
const check = spawn(process.execPath, process.argv.slice(2), {
  detached: true,
  stdio: ['ignore', 'pipe', 'inherit'],
});
let part = 'preparation';
let begun = Date.now();
let limit;
let hasEnded = false;
const total = { PASS: 0, FAIL: 0 };
const sayTotal = () =>
  console.log(`TOTAL ${total.PASS} passed, ${total.FAIL} failed`);
const took = () => `${Math.round((Date.now() - begun) / 1000)} s`;
const say = async (word, name, more) =>
  console.log(`${word} ${name} (${more}, free ${await freeSpace()})`);

async function tooLong(seconds) {
  console.log(`FAIL limit (${part}, ${seconds} s)`);
  total.FAIL += 1;
  try {
    process.kill(-check.pid, 'SIGKILL');
  } catch {}
  await say('END', part, took());
  sayTotal();
  // Whoever can't be ended is not waited for.
  process.exit(1);
}
function setLimit(seconds) {
  clearTimeout(limit);
  limit = setTimeout(tooLong, seconds * 1000, seconds);
}
setLimit(FIRST_SECONDS);

for await (const line of createInterface({ input: check.stdout })) {
  const [, name, seconds] = /^PART (\w+) (\d+)$/u.exec(line) ?? [];
  if (!name) {
    console.log(line);
    const [, word] = /^(PASS|FAIL) /u.exec(line) ?? [];
    if (word) total[word] += 1;
    hasEnded ||= /^PASS end( |$)/u.test(line);
    continue;
  }
  const last = [part, took()];
  part = name;
  begun = Date.now();
  setLimit(Number(seconds));
  await say('END', ...last);
  await say('START', name, `limit ${seconds} s`);
}
const code =
  check.exitCode ?? (await new Promise((r) => check.once('exit', r)));
clearTimeout(limit);
await say('END', part, took());
if (!hasEnded) console.log('FAIL the check did not reach its end');
sayTotal();
process.exit(code === 0 && hasEnded ? 0 : 1);
