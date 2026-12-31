// The complete environment of a unit test task whose result may be reused.
// Turbo hands many machine variables to tasks without counting them, so these
// tasks start from this short list on main and on pull requests.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { nodeOptions } = require('./unit-test-outside');

const fixed = Object.freeze({
  CI: 'true',
  GITHUB_ACTIONS: 'true',
  LANG: 'C.UTF-8',
  // Only this option, never one of the machine.
  NODE_OPTIONS: nodeOptions,
  TZ: 'UTC',
  // Local fixtures, no credentials.
  NEXT_PUBLIC_PROXY_API_KEY: '',
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: '',
  NEXT_PUBLIC_SUPABASE_URL: '',
  PROXY_API_KEY: '',
  SUPABASE_SECRET_KEY: 'sb_secret_ci_placeholder',
});

function findBun(env) {
  const bun = (env.PATH ?? '')
    .split(path.delimiter)
    .map((dir) => path.join(dir, 'bun'))
    .find((file) => path.isAbsolute(file) && fs.existsSync(file));
  if (!bun) throw new Error('bun is missing');
  return bun;
}

function unitTestEnvironment(env) {
  if (!env.HOME) throw new Error('HOME is missing');
  const dirs = [
    path.dirname(findBun(env)),
    path.dirname(process.execPath),
    '/usr/local/bin',
    '/usr/bin',
    '/bin',
  ];
  return { ...fixed, HOME: env.HOME, PATH: dirs.join(path.delimiter) };
}

// Only GitHub names its image, so results never match on other machines.
function unitTestToolchain(env) {
  return {
    node: process.version,
    bun: execFileSync(findBun(env), ['--version'], { encoding: 'utf8' }).trim(),
    platform: process.platform,
    arch: process.arch,
    image:
      env.ImageOS && env.ImageVersion && env.ImageOS + '/' + env.ImageVersion,
  };
}

module.exports = { unitTestEnvironment, unitTestToolchain, findBun };
