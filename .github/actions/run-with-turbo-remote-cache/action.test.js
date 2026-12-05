const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

const actionPath = path.join(__dirname, 'action.yml');
const actionSource = fs.readFileSync(actionPath, 'utf8');

function readRunScript() {
  const marker = '      run: |\n';
  const markerIndex = actionSource.indexOf(marker);

  assert.notEqual(markerIndex, -1, 'expected composite action run block');

  return actionSource
    .slice(markerIndex + marker.length)
    .split('\n')
    .map((line) => (line.startsWith('        ') ? line.slice(8) : line))
    .join('\n');
}

function runAction(env, cwd) {
  return spawnSync('bash', ['-s'], {
    encoding: 'utf8',
    cwd,
    env: {
      ...process.env,
      TURBO_CACHE_INPUT_API: '',
      TURBO_CACHE_INPUT_SIGNATURE_KEY: '',
      TURBO_CACHE_INPUT_TEAM: '',
      TURBO_CACHE_INPUT_TOKEN: '',
      TURBO_CACHE_REQUIRE_SIGNATURE: 'false',
      ...env,
    },
    input: readRunScript(),
  });
}

test('runs locally and clears inherited remote-cache credentials without a token', () => {
  const result = runAction({
    TURBO_API: 'https://inherited.invalid',
    TURBO_CACHE_COMMAND: `test -z "\${TURBO_TOKEN:-}" && test -z "\${TURBO_TEAM:-}" && test -z "\${TURBO_API:-}" && test -z "\${TURBO_REMOTE_CACHE_SIGNATURE_KEY:-}"`,
    TURBO_CACHE_INPUT_TEAM: 'public-team-slug',
    TURBO_REMOTE_CACHE_SIGNATURE_KEY: 'inherited-signature',
    TURBO_TEAM: 'inherited-team',
    TURBO_TOKEN: 'inherited-token',
  });

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Turbo remote cache disabled/u);
});

test('falls back to local caching when api is unset even with token and team', () => {
  const result = runAction({
    TURBO_API: 'https://inherited.invalid',
    TURBO_CACHE_COMMAND: `test -z "\${TURBO_TOKEN:-}" && test -z "\${TURBO_TEAM:-}" && test -z "\${TURBO_API:-}" && test -z "\${TURBO_REMOTE_CACHE_SIGNATURE_KEY:-}"`,
    TURBO_CACHE_INPUT_TEAM: 'test-team',
    TURBO_CACHE_INPUT_TOKEN: 'test-token',
    TURBO_TEAM: 'inherited-team',
    TURBO_TOKEN: 'inherited-token',
  });

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /No explicit TURBO_API was provided/u);
});

test('falls back to local caching when team is missing with api and token', () => {
  const result = runAction({
    TURBO_CACHE_COMMAND: `test -z "\${TURBO_TOKEN:-}" && test -z "\${TURBO_TEAM:-}" && test -z "\${TURBO_API:-}"`,
    TURBO_CACHE_INPUT_API: 'https://cache.test',
    TURBO_CACHE_INPUT_TOKEN: 'test-token',
  });

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /No team was provided/u);
});

test('passes optional API and signature values only to the wrapped command', () => {
  const result = runAction({
    TURBO_CACHE_COMMAND:
      'test "$TURBO_TOKEN" = test-token && test "$TURBO_TEAM" = test-team && test "$TURBO_API" = https://cache.test && test "$TURBO_REMOTE_CACHE_SIGNATURE_KEY" = test-signature',
    TURBO_CACHE_INPUT_API: 'https://cache.test',
    TURBO_CACHE_INPUT_SIGNATURE_KEY: 'test-signature',
    TURBO_CACHE_INPUT_TEAM: 'test-team',
    TURBO_CACHE_INPUT_TOKEN: 'test-token',
  });

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Turbo remote cache enabled/u);
});

test('signed mode requires a key and enables verification only in a temporary config', (t) => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'signed-turbo-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  fs.writeFileSync(path.join(cwd, 'turbo.json'), '{"tasks":{"test":{}}}');
  const settings = {
    RUNNER_TEMP: cwd,
    TURBO_CACHE_INPUT_API: 'https://cache.test',
    TURBO_CACHE_INPUT_TEAM: 'test-team',
    TURBO_CACHE_INPUT_TOKEN: 'test-token',
    TURBO_CACHE_REQUIRE_SIGNATURE: 'true',
  };
  for (const key of ['', 'too-short']) {
    const local = runAction(
      {
        ...settings,
        TURBO_CACHE_COMMAND:
          'test -z "${TURBO_TOKEN:-}${TURBO_CACHE_INPUT_TOKEN:-}${TURBO_CACHE_INPUT_SIGNATURE_KEY:-}"',
        TURBO_CACHE_INPUT_SIGNATURE_KEY: key,
      },
      cwd
    );
    assert.equal(local.status, 0, local.stderr);
    assert.match(local.stdout, /signing key of at least 32 bytes/u);
  }
  const remote = runAction(
    {
      ...settings,
      TURBO_CACHE_COMMAND:
        'jq -e ".remoteCache.signature and .futureFlags.longerSignatureKey and (.tasks | has(\\"test\\"))" "$TURBO_ROOT_TURBO_JSON"',
      TURBO_CACHE_INPUT_SIGNATURE_KEY: 'x'.repeat(32),
    },
    cwd
  );
  assert.equal(remote.status, 0, remote.stderr);
  assert.match(remote.stdout, /Turbo remote cache enabled/u);
  assert.deepEqual(fs.readdirSync(cwd), ['turbo.json']);
  assert.equal(
    fs.readFileSync(path.join(cwd, 'turbo.json'), 'utf8'),
    '{"tasks":{"test":{}}}'
  );
});

test('keeps credentials step-scoped instead of writing GitHub environment state', () => {
  const githubEnvironmentFile = ['GITHUB', 'ENV'].join('_');

  assert.equal(actionSource.includes(githubEnvironmentFile), false);
  assert.doesNotMatch(actionSource, />>/u);
  assert.match(
    actionSource,
    /TURBO_CACHE_INPUT_TOKEN: \$\{\{ inputs\.token \}\}/u
  );
});
