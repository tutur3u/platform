import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  DISPATCH_INPUTS,
  DISPATCHED_WORKFLOWS,
  candidateBranch,
} from './release-candidate-core.mjs';
import { createGitHub } from './release-candidate.mjs';

// A release candidate never runs the full CodeQL pass: Security Checks is
// dispatched with codeql=false, and codeql.yml is dispatched on the candidate
// ref, where it is diff-scoped from the newest successful main push scan,
// gated on new high or critical results, and never uploads.
const require = createRequire(import.meta.url);
const { workflows } = require('./protected-workflow-concurrency-helpers.js');
const {
  evaluateExpression,
  renderTemplate,
} = require('./github-expression-test-helper.js');
const SHA = 'c'.repeat(40);
const codeql = workflows['codeql.yml'];
const security = workflows['security-checks.yaml'];

function recordingGitHub(answer) {
  const calls = [];
  const github = createGitHub({
    token: 't',
    repository: 'tutur3u/platform',
    fetchImpl: async (url, init) => {
      const file = /workflows\/([^/]+)\/dispatches/u.exec(url)?.[1];
      const body = JSON.parse(init.body);
      calls.push({ file, body });
      return new Response(null, { status: answer(file, body) });
    },
  });
  return { github, calls };
}

test('the candidate set dispatches codeql.yml and a register-only Security Checks', () => {
  assert.ok(DISPATCHED_WORKFLOWS.includes('codeql.yml'));
  assert.ok(DISPATCHED_WORKFLOWS.includes('security-checks.yaml'));
  assert.deepEqual(DISPATCH_INPUTS['security-checks.yaml'], {
    codeql: 'false',
  });
  // Every input sent must exist on the dispatched workflow.
  for (const [file, inputs] of Object.entries(DISPATCH_INPUTS)) {
    const declared = workflows[file].on.workflow_dispatch?.inputs ?? {};
    for (const name of Object.keys(inputs))
      assert.ok(Object.hasOwn(declared, name), `${file} lacks input ${name}`);
  }
});

test('Security Checks is dispatched with codeql=false; other workflows send no inputs', async () => {
  const { github, calls } = recordingGitHub(() => 204);
  assert.equal(await github.dispatch('security-checks.yaml', SHA), true);
  assert.equal(await github.dispatch('codeql.yml', SHA), true);
  assert.deepEqual(calls, [
    {
      file: 'security-checks.yaml',
      body: { ref: candidateBranch(SHA), inputs: { codeql: 'false' } },
    },
    { file: 'codeql.yml', body: { ref: candidateBranch(SHA) } },
  ]);
});

test('a commit older than the codeql input is dispatched again without inputs', async () => {
  const { github, calls } = recordingGitHub((_file, body) =>
    body.inputs ? 422 : 204
  );
  assert.equal(await github.dispatch('security-checks.yaml', SHA), true);
  assert.deepEqual(
    calls.map(({ body }) => body),
    [
      { ref: candidateBranch(SHA), inputs: { codeql: 'false' } },
      { ref: candidateBranch(SHA) },
    ]
  );
  const old = recordingGitHub(() => 422);
  assert.equal(await old.github.dispatch('security-checks.yaml', SHA), false);
  assert.equal(old.calls.length, 2);
});

test('Security Checks keeps its full CodeQL pass for schedules and default dispatches', () => {
  const input = security.on.workflow_dispatch.inputs.codeql;
  assert.equal(input.type, 'boolean');
  assert.equal(input.default, true);
  const condition = security.jobs.codeql.if;
  assert.match(condition, /needs\.scope\.outputs\.register == 'true'/u);
  assert.match(
    condition,
    /\(github\.event_name != 'workflow_dispatch' \|\| inputs\.codeql\)/u
  );
  // The register still runs, and still fails on open high or critical findings.
  assert.match(security.jobs.register.if, /always\(\)/u);
  assert.deepEqual(security.jobs.register.needs.includes('codeql'), true);
});

function selectStep() {
  const step = codeql.jobs.scope.steps.find(
    (s) => s.name === 'Select CodeQL languages'
  );
  assert.ok(step, 'scope selection step');
  return step.run;
}

// Runs the real selection script with stub scope scripts that report which
// selector ran, for each event and ref.
function selectorFor(eventName, ref) {
  const dir = mkdtempSync(join(tmpdir(), 'codeql-select-'));
  try {
    mkdirSync(join(dir, 'scripts', 'ci'), { recursive: true });
    writeFileSync(
      join(dir, 'scripts', 'ci', 'codeql-push-scope.js'),
      'console.log("selector=push-scope")\n'
    );
    writeFileSync(
      join(dir, 'scripts', 'ci', 'security-paths.js'),
      'console.log("selector=security-paths")\n'
    );
    const output = join(dir, 'out');
    writeFileSync(output, '');
    const stdout = execFileSync('bash', ['-c', selectStep()], {
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        AVAILABLE: 'true',
        EVENT_NAME: eventName,
        GITHUB_REF: ref,
        GITHUB_OUTPUT: output,
        TRUSTED_SCOPE: dir,
      },
    });
    return /selector=(\S+)/u.exec(stdout)?.[1];
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('a candidate dispatch is diff-scoped like a main push; other runs keep their scope', () => {
  assert.equal(
    selectorFor('workflow_dispatch', `refs/heads/${candidateBranch(SHA)}`),
    'push-scope'
  );
  assert.equal(selectorFor('push', 'refs/heads/main'), 'push-scope');
  assert.equal(selectorFor('push', 'refs/heads/production'), 'push-scope');
  assert.equal(
    selectorFor('workflow_dispatch', 'refs/heads/main'),
    'security-paths'
  );
  assert.equal(selectorFor('push', 'refs/heads/feature/x'), 'security-paths');
  assert.equal(
    selectorFor('workflow_dispatch', 'refs/heads/release-candidates'),
    'security-paths'
  );
});

test('a candidate CodeQL run gates new high or critical results and never uploads', () => {
  const steps = codeql.jobs.analyze.steps;
  const analyze = steps.find((s) => s.name === 'Perform CodeQL analysis');
  const gate = steps.find(
    (s) => s.name === 'Fail on new high or critical results'
  );
  const candidate = {
    github: {
      event_name: 'workflow_dispatch',
      ref: `refs/heads/${candidateBranch(SHA)}`,
    },
    needs: { scope: { outputs: { manual: 'candidate' } } },
  };
  assert.equal(evaluateExpression(gate.if, candidate), true);
  assert.equal(renderTemplate(analyze.with.upload, candidate), 'never');
  // The candidate commit is on main, so its own gate script is trusted.
  const raw = readFileSync(
    new URL('../../.github/workflows/codeql.yml', import.meta.url),
    'utf8'
  );
  assert.match(
    raw,
    /if \[ "\$EVENT_NAME" = workflow_dispatch \]; then\n\s+trusted="HEAD"\n\s+fi/u
  );
  const upload = steps.find((s) => s.name === 'Upload main CodeQL results');
  assert.equal(
    evaluateExpression(upload.if, {
      github: {
        event_name: 'workflow_dispatch',
        ref: `refs/heads/${candidateBranch(SHA)}`,
      },
      needs: candidate.needs,
      steps: { config: { outputs: { config: '' } } },
    }),
    false
  );
});

test('the release-candidate runbook names the CodeQL evidence', () => {
  const doc = readFileSync(
    new URL(
      '../../apps/docs/build/devops/release-candidates.mdx',
      import.meta.url
    ),
    'utf8'
  );
  assert.match(doc, /codeql\.yml/u);
  assert.match(doc, /codeql=false/u);
});
