// Measures whether Chat rooms sleep and still tell others afterwards, and, only
// on Cloudflare, whether alarms in a row share one CPU budget. It uses Chat's own
// room code in a Worker of its own, with invented people only.
//
//   SLEEP_PROBE_UNTIL=<ISO time> vp build        in fixtures/sleep-probe
//   node sleep-probe.mjs deploy                  write token
//   node sleep-probe.mjs sleep [--local]
//   node sleep-probe.mjs alarms --sizes=500,1500 [--local]   tail token
//   node sleep-probe.mjs remove                  write token
//
// Tokens come from CLOUDFLARE_API_TOKEN, with CLOUDFLARE_ACCOUNT_ID. `deploy`
// refuses if the name is taken, and notes the other Workers in the new file
// SLEEP_PROBE_LIST; `remove` compares with it. The measurements need
// SLEEP_PROBE_ORIGIN and SLEEP_PROBE_SECRET. `--local` runs them against the
// local runtime, which has no CPU limit and its own rule for when a room sleeps.
import { randomUUID } from 'node:crypto';
import { availableParallelism, loadavg } from 'node:os';
import { startCfViteWorker } from '../../../scripts/ci/cf-vite-worker.mjs';
import {
  deployProbe,
  PROBE_ROOT,
  removeProbe,
} from './sleep-probe/cloudflare.mjs';
import { runAlarms, runSleep } from './sleep-probe/scenarios.mjs';
import { judge, startTail } from './sleep-probe/tail.mjs';

const [command, ...options] = process.argv.slice(2);
const local = options.includes('--local');
const account = {
  accountId: process.env.CLOUDFLARE_ACCOUNT_ID,
  listFile: process.env.SLEEP_PROBE_LIST,
  token: process.env.CLOUDFLARE_API_TOKEN,
};

async function target() {
  if (!local) {
    const { origin, protocol } = new URL(process.env.SLEEP_PROBE_ORIGIN ?? '');
    if (protocol !== 'https:') throw new Error('SLEEP_PROBE_ORIGIN: no HTTPS');
    return { close() {}, origin, secret: process.env.SLEEP_PROBE_SECRET };
  }
  const secret = randomUUID() + randomUUID();
  process.env.SLEEP_PROBE_UNTIL = new Date(Date.now() + 3.6e6).toISOString();
  const server = await startCfViteWorker({
    mode: 'source',
    root: PROBE_ROOT,
    secrets: {
      CHAT_REALTIME_STOPPED: 'false',
      CHAT_REALTIME_TOKEN_SECRET: secret,
    },
  });
  return { close: () => server.close(), origin: server.origin, secret };
}

async function sleepCommand({ origin, secret }) {
  const { checks, notes, slept } = await runSleep(origin, secret);
  for (const { name, ok } of checks)
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`);
  for (const { name, slept: yes } of slept)
    console.log(`${yes ? 'SLEPT' : 'AWAKE'} ${name}`);
  for (const note of notes) console.log(`NOTE ${note}`);
  // Locally the rooms have to sleep, or the checks above say nothing about it.
  return (
    checks.every(({ ok }) => ok) &&
    (!local || slept.every((room) => room.slept))
  );
}

async function alarmsCommand({ origin, secret }) {
  const sizes = (
    options.find((o) => o.startsWith('--sizes='))?.slice(8) ?? '500'
  )
    .split(',')
    .map(Number);
  if (!sizes.every((n) => Number.isInteger(n) && n >= 50 && n <= 5000))
    throw new Error('--sizes takes numbers from 50 to 5000');
  for (const size of sizes) {
    const load = loadavg()[0] / availableParallelism();
    if (!local && load > 0.7) {
      console.log(`STOP before ${size}: this machine is busy`);
      return false;
    }
    let tail;
    const run = await runAlarms(origin, secret, {
      beforeReports: async () => {
        if (!local) tail = await startTail(account);
      },
      size,
    }).finally(async () => {
      if (tail) tail = await tail.stop();
    });
    const { alarms, ...counts } = run;
    console.log(JSON.stringify({ ...counts, alarms: alarms.length }));
    if (tail) console.log(JSON.stringify(judge(run, tail)));
    if (run.closed || run.missing) return false;
  }
  return true;
}

const commands = {
  alarms: alarmsCommand,
  deploy: () =>
    deployProbe({ ...account, secret: process.env.SLEEP_PROBE_SECRET }),
  remove: async () => {
    const changed = await removeProbe(account);
    console.log(
      `PASS the Worker and its rooms are gone, the others are the same`
    );
    console.log(`Content changed since: ${changed.join(', ') || 'none'}`);
  },
  sleep: sleepCommand,
};
if (!Object.hasOwn(commands, command ?? '')) {
  console.error('deploy, sleep, alarms or remove');
  process.exit(2);
}
const needsTarget = command === 'sleep' || command === 'alarms';
const on = needsTarget ? await target() : null;
try {
  if ((await commands[command](on)) === false) process.exitCode = 1;
  else console.log(`${command}: done`);
} finally {
  await on?.close();
}
process.exit(process.exitCode ?? 0);
