import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const { readWorkflow } = require('./workflow-yaml-test-helper.js');

const sha = 'dfd397cee0f3c5f8b230a152417c359ef00687e8';
const team = 'team.cloudflareaccess.com';
const login = `https://${team}/cdn-cgi/access/login/mastermind.tuturuuu.com`;
const gate = readWorkflow('mastermind-cloudflare.yaml').jobs.deploy.steps.find(
  (step) => step.id === 'gate'
).run;

// Stands in for curl: answers from the scenario by request path, writing the
// body and headers where the gate's probe asks for them. A list of answers
// is served in order, repeating its last.
const fakeCurl = `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
const at = (flag) => args[args.indexOf(flag) + 1];
const url = new URL(args.at(-1));
const path = url.pathname + url.search;
const scenario = JSON.parse(fs.readFileSync(process.env.GATE_SCENARIO, 'utf8'));
const counts = process.env.GATE_SCENARIO + '.counts';
const seen = fs.existsSync(counts) ? JSON.parse(fs.readFileSync(counts, 'utf8')) : {};
seen[path] = (seen[path] ?? 0) + 1;
fs.writeFileSync(counts, JSON.stringify(seen));
const entry = scenario[path] ?? scenario['*'];
const answer = Array.isArray(entry) ? entry[Math.min(seen[path], entry.length) - 1] : entry;
fs.writeFileSync(at('--output'), answer.body ?? '');
fs.writeFileSync(at('--dump-header'), (answer.headers ?? []).join('\\r\\n') + '\\r\\n');
process.stdout.write(answer.code + ' ' + (answer.location ?? ''));
`;

const accessLogin = { code: 302, location: `${login}?redirect_url=%2F` };
const privateHeaders = ['cache-control: private, no-store'];
const identity = (body) => ({
  code: 200,
  headers: [...privateHeaders, 'content-type: application/json'],
  body: JSON.stringify(body),
});
const released = identity({
  appName: 'mastermind',
  commitHash: sha,
  builtAt: '2026-12-16T11:00:00.000Z',
});
const notFound = { code: 404, headers: privateHeaders, body: 'Not found' };
const bypassed = {
  '*': accessLogin,
  '/api/build-info': released,
  '/api/build-info/x': notFound,
  '/api/build-info?x': notFound,
};
const workerGate = {
  '*': { code: 403, headers: privateHeaders },
  '/': { code: 303, location: 'https://mastermind.tuturuuu.com/login' },
  '/login': {
    code: 303,
    location:
      'https://tuturuuu.com/login?returnUrl=https%3A%2F%2Fmastermind.tuturuuu.com%2Fverify-token',
  },
  '/en/ship': { code: 308, location: 'https://mastermind.tuturuuu.com/ship' },
  '/api/build-info': released,
  '/api/build-info/x': notFound,
  '/api/build-info?x': notFound,
};

function runGate(scenario, { withAccess = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'mastermind-gate-'));
  try {
    const bin = join(dir, 'bin');
    spawnSync('mkdir', [bin]);
    writeFileSync(join(bin, 'curl'), fakeCurl);
    chmodSync(join(bin, 'curl'), 0o755);
    // The gate's settle wait is real time; the stub returns at once.
    writeFileSync(join(bin, 'sleep'), '#!/bin/sh\nexit 0\n');
    chmodSync(join(bin, 'sleep'), 0o755);
    writeFileSync(join(dir, 'scenario.json'), JSON.stringify(scenario));
    const result = spawnSync(
      'bash',
      ['--noprofile', '--norc', '-eo', 'pipefail', '-c', gate],
      {
        encoding: 'utf8',
        env: {
          PATH: `${bin}:${process.env.PATH}`,
          RUNNER_TEMP: dir,
          SOURCE_SHA: sha,
          TEAM: withAccess ? team : '',
          GATE_SCENARIO: join(dir, 'scenario.json'),
        },
      }
    );
    return { ok: result.status === 0, output: result.stdout + result.stderr };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const passes = (scenario, options) => {
  const { ok, output } = runGate(scenario, options);
  assert.ok(ok, output);
};
const refuses = (scenario, reason, options) => {
  const { ok, output } = runGate(scenario, options);
  assert.equal(ok, false, 'gate passed');
  assert.match(output, reason);
};

test('behind Access, every path including build-info redirects before the bypass exists', () => {
  passes({ '*': accessLogin });
});

test('behind Access, the bypass exposes build-info alone with this release identity', () => {
  passes(bypassed);
});

test('the bypass may not reach any other path', () => {
  for (const path of [
    '/',
    '/api/build-infox',
    '/api/health',
    '/assets/probe.js',
  ]) {
    refuses({ ...bypassed, [path]: released }, /expected 302/u);
  }
});

test('build-info must name this release and nothing else', () => {
  refuses(
    {
      ...bypassed,
      '/api/build-info': identity({
        appName: 'mastermind',
        commitHash: 'a'.repeat(40),
        builtAt: 'x',
      }),
    },
    /does not report mastermind/u
  );
  refuses(
    {
      ...bypassed,
      '/api/build-info': identity({
        appName: 'mastermind',
        commitHash: sha,
        builtAt: 'x',
        commitMessage: 'private',
      }),
    },
    /does not report mastermind/u
  );
  refuses(
    {
      ...bypassed,
      '/api/build-info': {
        ...released,
        headers: ['cache-control: public, max-age=60'],
      },
    },
    /not private, no-store/u
  );
  refuses(
    {
      ...bypassed,
      '/api/build-info': {
        ...released,
        headers: [...released.headers, 'set-cookie: a=b'],
      },
    },
    /set a cookie/u
  );
});

test('paths under build-info stay closed once it is public', () => {
  refuses({ ...bypassed, '/api/build-info/x': released }, /expected 404/u);
  refuses({ ...bypassed, '/api/build-info?x': released }, /expected 404/u);
  // An exact-path bypass leaves subpaths on the Access login.
  passes({ ...bypassed, '/api/build-info/x': accessLogin });
  refuses(
    {
      ...bypassed,
      '/api/build-info/x': { code: 302, location: 'https://evil.example/' },
    },
    /expected 302 to/u
  );
});

test('an edge still serving the previous release gets a bounded wait', () => {
  const stale = identity({
    appName: 'mastermind',
    commitHash: 'b'.repeat(40),
    builtAt: 'x',
  });
  passes({ ...bypassed, '/api/build-info': [stale, stale, released] });
  refuses(
    { ...bypassed, '/api/build-info': stale },
    /does not report mastermind/u
  );
});

test('build-info must be one complete identity object', () => {
  refuses(
    {
      ...bypassed,
      '/api/build-info': {
        ...released,
        body: `${released.body}\n${released.body}`,
      },
    },
    /does not report mastermind/u
  );
  refuses(
    {
      ...bypassed,
      '/api/build-info': identity({
        appName: 'mastermind',
        commitHash: sha,
        builtAt: '',
      }),
    },
    /does not report mastermind/u
  );
});

test('while build-info redirects, the paths under it redirect too', () => {
  refuses({ '*': accessLogin, '/api/build-info?x': notFound }, /expected 302/u);
});

test('without Access, the Worker gate serves build-info and refuses the rest', () => {
  passes(workerGate, { withAccess: false });
  refuses(
    {
      ...workerGate,
      '/api/build-info': { code: 403, headers: privateHeaders },
    },
    /expected 200/u,
    { withAccess: false }
  );
  refuses({ ...workerGate, '/api/build-infox': released }, /expected 403/u, {
    withAccess: false,
  });
});
