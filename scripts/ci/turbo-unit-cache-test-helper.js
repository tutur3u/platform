const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const {
  evaluateExpression,
  renderTemplate,
} = require('./github-expression-test-helper');
const { readWorkflow } = require('./workflow-yaml-test-helper');

const workflow = readWorkflow('turbo-unit-tests.yaml');
const cacheAction = './.github/actions/run-with-turbo-remote-cache';
const vars = { TURBO_API: 'https://cache.example.test', TURBO_TEAM: 'ci-team' };
const secrets = {
  TURBO_TOKEN: 'legacy-token',
  TURBO_CACHE_GHA_TOKEN: 'dedicated-writer',
  TURBO_REMOTE_CACHE_SIGNATURE_KEY: 'x'.repeat(32),
};

function cacheTrust(t, github) {
  const gate = workflow.jobs['cache-gate'];
  if (!gate || (gate.if && !evaluateExpression(gate.if, { github }))) {
    return 'false';
  }

  const [step] = gate.steps;
  const dir = mkdtempSync(join(tmpdir(), 'turbo-cache-gate-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const output = join(dir, 'output');
  writeFileSync(output, '');
  execFileSync(
    'bash',
    ['--noprofile', '--norc', '-euo', 'pipefail', '-c', step.run],
    {
      env: {
        GITHUB_ACTOR: github.actor,
        GITHUB_EVENT_NAME: github.event_name,
        GITHUB_OUTPUT: output,
        GITHUB_REF: github.ref,
      },
    }
  );
  const result = /^trusted=(true|false)\n$/u.exec(readFileSync(output, 'utf8'));
  assert.ok(result, 'The gate writes one boolean output');
  return renderTemplate(gate.outputs.trusted, {
    steps: { [step.id]: { outputs: { trusted: result[1] } } },
  });
}

function renderBindings(bindings, scope) {
  return Object.fromEntries(
    Object.entries(bindings ?? {}).map(([key, value]) => [
      key,
      renderTemplate(value, scope),
    ])
  );
}

function cacheBindings(t, github, jobId = 'test-shards') {
  const scope = {
    github,
    vars,
    secrets,
    needs: { 'cache-gate': { outputs: { trusted: cacheTrust(t, github) } } },
  };
  const job = workflow.jobs[jobId];
  const env = renderBindings(job.env, scope);
  return {
    env,
    steps: job.steps.map((step) => {
      const stepEnv = renderBindings(step.env, { ...scope, env });
      return {
        ...step,
        env: stepEnv,
        with: renderBindings(step.with, {
          ...scope,
          env: { ...env, ...stepEnv },
        }),
      };
    }),
  };
}

module.exports = {
  cacheAction,
  cacheBindings,
  cacheTrust,
  secrets,
  vars,
  workflow,
};
