import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const WORKFLOWS = join(import.meta.dirname, '..', '..', '.github', 'workflows');
const workflow = (name) =>
  JSON.parse(
    execFileSync(
      'ruby',
      [
        '-e',
        "require 'yaml'; require 'json'; data = YAML.load_file(ARGV.fetch(0)); data['on'] = data.delete(true) if data.key?(true); puts JSON.generate(data)",
        join(WORKFLOWS, `${name}.yaml`),
      ],
      { encoding: 'utf8' }
    )
  );
const image = (digit) =>
  `registry.cloudflare.com/${'a'.repeat(32)}/tuturuuu-playground@sha256:${digit.repeat(64)}`;

function inTemp(run) {
  const folder = mkdtempSync(join(tmpdir(), 'playground-release-'));
  try {
    return run(folder);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

// GitHub runs a step without a `shell` key with `bash -e`.
const bash = (script, cwd, env = {}) =>
  spawnSync('bash', ['-e', '-c', script], {
    cwd,
    encoding: 'utf8',
    env: { PATH: process.env.PATH, ...env },
  });

const production = workflow('playground-execution-production');
const pause = production.jobs.deploy.steps.find((step) =>
  step.name?.startsWith('Pause admission')
);

// A stand-in for curl: `live` is what the domain answers to each route.
function pauseWith({ firstDeploy = false, run = '401', control }) {
  return inTemp((folder) => {
    const log = join(folder, 'calls');
    writeFileSync(log, '');
    writeFileSync(
      join(folder, 'curl'),
      `#!/bin/bash
for last; do :; done
echo "$last" >> "$CALLS"
case "$last" in
  */run) printf '%s' "$RUN_STATUS"; [[ "$RUN_STATUS" != 000 ]] ;;
  */control) [[ -n "$CONTROL" ]] || exit 22; printf '%s' "$CONTROL" ;;
  *) exit 99 ;;
esac
`
    );
    chmodSync(join(folder, 'curl'), 0o755);
    const result = bash(pause.run, folder, {
      PATH: `${folder}:${process.env.PATH}`,
      CALLS: log,
      CONTROL: control ?? '',
      FIRST_DEPLOY: String(firstDeploy),
      PLAYGROUND_INGRESS_HOST: 'playground.test',
      PLAYGROUND_OPERATOR_SECRET: 'x'.repeat(32),
      RUN_STATUS: run,
    });
    return {
      ok: result.status === 0,
      calls: readFileSync(log, 'utf8').trim().split('\n'),
    };
  });
}

test('a release continues only after the live Worker confirms the pause', () => {
  const calls = ['https://playground.test/control'];
  assert.deepEqual(pauseWith({ control: '{"enabled":false,"active":2}' }), {
    ok: true,
    calls,
  });
  // No answer, an error status, a refused pause and a foreign answer.
  for (const control of [
    undefined,
    '{"enabled":true}',
    '{"enabled":false}<html>',
    '{}',
    '<html>',
  ]) {
    assert.deepEqual(pauseWith({ control }), { ok: false, calls });
  }
});

test('a first deploy skips the pause only while no Worker answers', () => {
  const calls = ['https://playground.test/run'];
  for (const run of ['000', '404', '522']) {
    assert.deepEqual(pauseWith({ firstDeploy: true, run }), {
      ok: true,
      calls,
    });
  }
  assert.deepEqual(pauseWith({ firstDeploy: true }), { ok: false, calls });
  const input = production.on.workflow_dispatch.inputs.first_deploy;
  assert.equal(input.type, 'boolean');
  assert.equal(input.default, false);
  assert.equal(pause.env.FIRST_DEPLOY, '${{ inputs.first_deploy }}');
});

test('the pause is the step right before the deploy and can stop it', () => {
  const { steps } = production.jobs.deploy;
  const deploy = steps[steps.indexOf(pause) + 1];
  assert.match(deploy.run, /cf deploy --prebuilt/);
  for (const step of [pause, deploy]) {
    assert.equal(step.if, undefined);
    assert.equal(step['continue-on-error'], undefined);
  }
});

test('every image check refuses a second image and an unreadable output', () => {
  const checks = [
    'learn-judge-production',
    'learn-judge-staging',
    'playground-execution-deploy',
    'playground-execution-production',
  ].flatMap((name) =>
    Object.values(workflow(name).jobs).flatMap((job) =>
      job.steps.flatMap(({ run = '' }) => {
        const lines = run.split('\n');
        const at = lines.findIndex((line) => line.startsWith('others='));
        return at < 0
          ? []
          : [['set -euo pipefail', ...lines.slice(at, at + 2)].join('\n')];
      })
    )
  );
  assert.equal(checks.length, 8);
  for (const check of checks) {
    inTemp((folder) => {
      const output = join(folder, '.cloudflare', 'output');
      mkdirSync(output, { recursive: true });
      const passes = (script = check) =>
        bash(script, folder, { PLAYGROUND_IMAGE: image('1') }).status === 0;
      writeFileSync(join(output, 'a.json'), `{"image":"${image('1')}"}`);
      assert.equal(passes(), true);
      writeFileSync(join(output, 'b.json'), `{"image":"${image('2')}"}`);
      assert.equal(passes(), false);
      rmSync(join(output, 'b.json'));
      // A failing search must not read as "no other image".
      const broken = (pattern) =>
        `grep() { [[ "$*" != *${pattern}* ]] || return 2; command grep "$@"; }\n${check}`;
      assert.equal(passes(broken('-rhoE')), false);
      assert.equal(passes(broken('-vxF')), false);
    });
  }
});
