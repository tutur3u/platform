#!/usr/bin/env node

// Entry point of .githooks/pre-push. The override and the missing-install
// message must work before the gate and its dependencies load.

const os = require('node:os');
const { restrictedHost } = require('./check-changed/hook-limits.js');
const { notRun, pushSkip } = require('./check-changed/push-skip.js');

function prePush(
  argv,
  {
    env = process.env,
    hostname = os.hostname(),
    load = () => require('./check-changed.js'),
    log = console.log,
  } = {}
) {
  const skip = pushSkip(env);
  if (skip) {
    log(notRun(skip));
    return skip.failed ? 1 : 0;
  }
  let gate;
  try {
    gate = load();
  } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error;
    const host = restrictedHost(hostname, env);
    const missing = 'dependencies are not installed here';
    log(
      notRun(
        host
          ? { reason: `${missing}; ${host}` }
          : { failed: true, reason: `${missing}; run \`bun install\`` }
      )
    );
    return host ? 0 : 1;
  }
  return gate.main(['--hook', ...argv]);
}

if (require.main === module) {
  try {
    process.exitCode = prePush(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}

module.exports = { prePush };
