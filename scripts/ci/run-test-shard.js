#!/usr/bin/env node
const { spawn, spawnSync } = require('node:child_process');
const path = require('node:path');
const { withDisposableRedis } = require('./disposable-redis.js');
const {
  commandForMeetCore,
  commandForShard,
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
if (mode !== '--plan') {
  const run = (args, env, signal) =>
    new Promise((resolve, reject) => {
      const child = spawn('bun', args, {
        cwd: root,
        stdio: 'inherit',
        env,
        detached: process.platform !== 'win32',
      });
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
    packages: shard.packages,
    run: async (env, signal) => {
      const result = await run(args, env, signal);
      if (result !== 0 || !shard.meetCore) return result;
      return run(commandForMeetCore(shard, coverage), env, signal);
    },
  })
    .then((code) => {
      process.exitCode = code;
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
    })
    .catch((error) => {
      console.error('Test shard fixture/execution failed:', error.message);
      process.exitCode = 1;
    });
}
