// CPU time per alarm. A Worker cannot measure its own: its clock stands still
// while it computes. `wrangler tail` reports it for every event.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

export const WORKER = 'tuturuuu-chat-sleep-probe';
export const CPU_LIMIT_MS = 50;
const GAP_MS = 1_000;
const wrangler = fileURLToPath(
  new URL('../../../../node_modules/.bin/wrangler', import.meta.url)
);

/** `--format json` prints one indented object after the other. */
export function parseTail(text) {
  return text
    .split(/^(?=\{$)/mu)
    .filter((part) => /^\}$/mu.test(part))
    .map((part) => JSON.parse(part.slice(0, part.search(/^\}$/mu) + 1)));
}

/** Follows the probe Worker, and only it, with a token that can only read. */
export async function startTail({ accountId, token }) {
  const cwd = mkdtempSync(path.join(tmpdir(), 'sleep-probe-tail-'));
  const child = spawn(wrangler, ['tail', WORKER, '--format', 'json'], {
    cwd,
    env: {
      CLOUDFLARE_ACCOUNT_ID: accountId,
      CLOUDFLARE_API_TOKEN: token,
      HOME: cwd,
      PATH: process.env.PATH,
      WRANGLER_SEND_METRICS: 'false',
    },
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const ended = new Promise((resolve) => {
    child.once('exit', resolve);
    child.once('error', resolve);
  });
  let text = '';
  child.stdout.setEncoding('utf8').on('data', (chunk) => (text += chunk));
  await sleep(8_000);
  return {
    async stop() {
      // Events can arrive a little after they happened.
      await sleep(10_000);
      child.kill('SIGINT');
      await ended;
      rmSync(cwd, { force: true, recursive: true });
      return parseTail(text);
    },
  };
}

/** Judges one run by the alarms the log and the room itself recorded. */
export function judge(run, events) {
  const alarms = events
    .filter((e) => e.event?.scheduledTime && e.entrypoint === 'ProbeInboxRoom')
    .filter((e) => e.eventTimestamp >= (run.alarms[0] ?? 0) - GAP_MS)
    .filter((e) => e.eventTimestamp <= (run.alarms.at(-1) ?? 0) + GAP_MS)
    .sort((a, b) => a.eventTimestamp - b.eventTimestamp);
  const failed = alarms.filter((e) => e.outcome !== 'ok');
  const stopped = failed.filter((e) => e.outcome === 'exceededCpu');
  const rows = [];
  let last = -Infinity;
  for (const alarm of alarms) {
    if (alarm.eventTimestamp - last > GAP_MS) rows.push([]);
    rows.at(-1).push(alarm.cpuTime);
    last = alarm.eventTimestamp;
  }
  const sum = Math.max(0, ...rows.map((r) => r.reduce((a, b) => a + b, 0)));
  const most = Math.max(0, ...alarms.map((e) => e.cpuTime));
  const longest = Math.max(0, ...rows.map((r) => r.length));
  const result = { logged: alarms.length, longest, most, sum };
  const say = (verdict) => ({ ...result, verdict });

  if (alarms.some((e) => typeof e.cpuTime !== 'number'))
    return say('UNCLEAR: the log has no CPU time');
  if (stopped.length)
    return say(
      stopped.some((e) => e.cpuTime <= CPU_LIMIT_MS)
        ? 'SHARED BUDGET: an alarm was stopped below the limit'
        : 'TOO MUCH: one alarm alone is over the limit'
    );
  if (failed.length) return say(`UNCLEAR: an alarm ended ${failed[0].outcome}`);
  if (alarms.length < run.alarms.length)
    return say(`UNCLEAR: ${alarms.length} of ${run.alarms.length} in the log`);
  if (run.closed || run.missing)
    return say('UNCLEAR: something was lost, but no alarm was stopped');
  if (most > CPU_LIMIT_MS)
    return say('TOO MUCH: one alarm alone is over the limit');
  if (sum > CPU_LIMIT_MS) return say('NO SHARED BUDGET seen at this size');
  return say('DOES NOT MATTER: together below the limit');
}
