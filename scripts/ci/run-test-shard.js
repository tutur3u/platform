#!/usr/bin/env node
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { createInterface } = require('node:readline');
const { withDisposableRedis } = require('./disposable-redis.js');
const {
  commandForParts,
  commandForShard,
  commandsForLanes,
  planUnitShards,
} = require('./test-shards.js');

const [index, total, mode] = process.argv.slice(2);
if (
  !/^\d+$/.test(index ?? '') ||
  !/^\d+$/.test(total ?? '') ||
  (mode && mode !== '--coverage' && mode !== '--plan')
) {
  throw new Error(
    'Usage: node scripts/ci/run-test-shard.js <zero-based-index> <total> [--coverage|--plan]'
  );
}
const root = path.resolve(__dirname, '../..');
const shards = planUnitShards(root, Number(total));
const coverage = mode === '--coverage';
const args = commandForShard(shards, Number(index), coverage);
const shard = shards[Number(index)];
console.log(
  JSON.stringify({
    shard: Number(index),
    total: Number(total),
    ...shard,
  })
);
// Off unless the workflow sets the mode. See unit-test-shard.js.
const reuse =
  coverage && process.env.UNIT_TEST_REUSE
    ? require('./unit-test-shard.js').prepare({ root, shard, env: process.env })
    : undefined;
if (shard.unmeasured?.length && Number(index) === 0)
  console.log(
    `::warning title=Long test suites without a stored time::${shard.unmeasured.join(', ')}. Shards may be uneven. Run scripts/ci/update-test-shard-durations.js with the job logs of recent main runs.`
  );
// Unit tests may not leave this computer; see refuse-outside-connections.cjs.
const outside = path.join(root, '.turbo/outside-connections');
function readOutsideConnections() {
  if (!fs.existsSync(outside)) return [];
  const lines = fs
    .readdirSync(outside)
    .flatMap((file) =>
      fs.readFileSync(path.join(outside, file), 'utf8').trim().split('\n')
    );
  return [...new Set(lines)].map((line) => JSON.parse(line));
}
if (mode !== '--plan') {
  fs.rmSync(outside, { recursive: true, force: true });
  const guard = path.join(__dirname, 'refuse-outside-connections.cjs');
  process.env.NODE_OPTIONS = [
    process.env.NODE_OPTIONS,
    `--require=${JSON.stringify(guard)}`,
  ]
    .filter(Boolean)
    .join(' ');
  // Lanes write to one log. Print each grouped task as a whole, so that two
  // finished tasks do not mix. Turbo prints a failed task without a group, so
  // its lines pass through one by one.
  const printTasks = (stream) => {
    let block = '';
    let open = false;
    const lines = createInterface({ input: stream, crlfDelay: Infinity });
    lines.on('line', (line) => {
      block += line + '\n';
      if (line.includes('::group::')) open = true;
      if (line.includes('::endgroup::')) open = false;
      if (open) return;
      process.stdout.write(block);
      block = '';
    });
    lines.on('close', () => process.stdout.write(block));
  };
  const run = (args, env, signal, lane = false) =>
    new Promise((resolve, reject) => {
      const child = spawn('bun', args, {
        cwd: root,
        stdio: lane ? ['ignore', 'pipe', 'inherit'] : 'inherit',
        env,
        detached: process.platform !== 'win32',
      });
      if (lane) printTasks(child.stdout);
      let timer;
      let exitCode;
      let graceFinished = false;
      const stop = () => {
        const kill = (signal) => {
          if (!child.pid) return;
          try {
            if (process.platform === 'win32') child.kill(signal);
            else process.kill(-child.pid, signal);
          } catch (error) {
            if (error.code !== 'ESRCH') throw error;
          }
        };
        kill('SIGTERM');
        timer = setTimeout(() => {
          kill('SIGKILL');
          graceFinished = true;
          if (exitCode !== undefined) resolve(exitCode);
        }, 5000);
      };
      signal?.addEventListener('abort', stop, { once: true });
      if (signal?.aborted) stop();
      child.once('error', reject);
      child.once('close', (code) => {
        signal?.removeEventListener('abort', stop);
        exitCode = code ?? 1;
        if (!signal?.aborted || graceFinished) {
          clearTimeout(timer);
          resolve(exitCode);
        }
      });
    });
  withDisposableRedis({
    packages: [...shard.packages, ...(shard.split ?? []).flat()],
    run: async (env, signal) => {
      if (!shard.lanes) return run(args, env, signal);
      // Wait for both lanes even if one cannot start: they share Redis.
      const results = await Promise.allSettled(
        commandsForLanes(reuse?.shard ?? shard, coverage).map(
          async (command, lane) => {
            // These run first, so that every one of them leaves a result.
            const early = reuse?.commands[lane]
              ? await run(reuse.commands[lane], reuse.env, signal, true)
              : 0;
            const result = await run(command, env, signal, true);
            const names = shard.split[lane];
            if (result !== 0 || !names.length) return early || result;
            const parts = commandForParts(names, shard.part, coverage);
            return early || (await run(parts, env, signal, true));
          }
        )
      );
      const broken = results.find(({ status }) => status === 'rejected');
      if (broken) throw broken.reason;
      return results.find(({ value }) => value !== 0)?.value ?? 0;
    },
  })
    .then((code) => {
      process.exitCode = code;
      reuse?.finish();
      if (
        process.exitCode === 0 &&
        coverage &&
        shard.packages.includes('@tuturuuu/meet')
      ) {
        const focusedEnv = Object.fromEntries(
          Object.entries(process.env).filter(
            ([name]) => !name.startsWith('TURBO_')
          )
        );
        const focused = spawnSync(
          'bun',
          [
            'x',
            '--no-install',
            'vitest',
            'run',
            '--config',
            'vitest.native-auth.config.ts',
            '--maxWorkers=1',
            '--coverage',
            '--coverage.reportsDirectory=coverage/native-auth',
          ],
          {
            cwd: path.join(root, 'apps/meet'),
            stdio: 'inherit',
            env: focusedEnv,
          }
        );
        if (focused.error) throw focused.error;
        process.exitCode = focused.status ?? 1;
      }
      for (const { host, test } of readOutsideConnections()) {
        console.error(`Refused a connection to ${host} from ${test}`);
        process.exitCode ||= 1;
      }
    })
    .catch((error) => {
      console.error('Test shard fixture/execution failed:', error.message);
      process.exitCode = 1;
    });
}
