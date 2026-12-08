import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const WORKFLOWS = path.join(REPO_ROOT, '.github/workflows');
const STORE_WORKFLOW = 'mobile-deploy-stores.yaml';
const MAC_JOB = 'publish-macos-app-store';
const ALLOWED_RUN =
  /with-apple-bundle\.mjs macos-(preflight|upload|verify)(\s|$)/u;
const KEY = /MAC_STORE_ASC_/u;

// Splits a workflow into jobs, and each job into steps, by indentation. This
// is a line scan on purpose: it needs no YAML dependency and fails closed on a
// reference it cannot place.
function jobsOf(text) {
  const jobs = new Map();
  let current = null;
  let inJobs = false;
  for (const line of text.split('\n')) {
    if (/^jobs:\s*$/u.test(line)) {
      inJobs = true;
      continue;
    }
    if (!inJobs) continue;
    if (/^\S/u.test(line)) {
      inJobs = false;
      continue;
    }
    const header = /^ {2}([A-Za-z0-9_-]+):\s*$/u.exec(line);
    if (header) {
      current = { name: header[1], lines: [] };
      jobs.set(current.name, current);
    } else if (current) current.lines.push(line);
  }
  return jobs;
}

function stepsOf(job) {
  const steps = [];
  let current = null;
  for (const line of job.lines) {
    if (/^ {6}- /u.test(line)) {
      current = [];
      steps.push(current);
    }
    if (current) current.push(line);
  }
  return steps;
}

test('MAC_STORE_ASC_* appears in no workflow except the store workflow', () => {
  for (const file of readdirSync(WORKFLOWS)) {
    if (!/\.ya?ml$/u.test(file) || file === STORE_WORKFLOW) continue;
    assert.equal(
      KEY.test(readFileSync(path.join(WORKFLOWS, file), 'utf8')),
      false,
      `${file} must not reference MAC_STORE_ASC_*`
    );
  }
});

test('only the Mac job reads MAC_STORE_ASC_*, and only in the three macos steps', () => {
  const text = readFileSync(path.join(WORKFLOWS, STORE_WORKFLOW), 'utf8');
  const jobs = jobsOf(text);
  assert.ok(jobs.has(MAC_JOB), `${MAC_JOB} job exists`);
  let referencingSteps = 0;
  for (const job of jobs.values()) {
    const body = job.lines.join('\n');
    if (job.name !== MAC_JOB) {
      assert.equal(
        KEY.test(body),
        false,
        `job ${job.name} must not reference MAC_STORE_ASC_*`
      );
      continue;
    }
    for (const step of stepsOf(job)) {
      const stepText = step.join('\n');
      if (!KEY.test(stepText)) continue;
      referencingSteps += 1;
      assert.match(
        stepText,
        ALLOWED_RUN,
        'a step reading MAC_STORE_ASC_* must run a macos-preflight, macos-upload or macos-verify bundle wrapper'
      );
      for (const name of [
        'MAC_STORE_ASC_KEY_ID',
        'MAC_STORE_ASC_ISSUER_ID',
        'MAC_STORE_ASC_PRIVATE_KEY',
      ])
        assert.match(
          stepText,
          new RegExp(`${name}: \\$\\{\\{ secrets\\.${name} \\}\\}`, 'u')
        );
    }
    // Anything outside a step (job-level env, if:) would expose the secret to
    // every step of the job.
    const outsideSteps = job.lines
      .slice(
        0,
        job.lines.findIndex((line) => /^ {6}- /u.test(line))
      )
      .join('\n');
    assert.equal(KEY.test(outsideSteps), false, 'no job-level reference');
  }
  assert.equal(referencingSteps, 3);
});

test('the bundle wrapper limits the override to the three macos steps', () => {
  const source = readFileSync(
    path.join(REPO_ROOT, 'scripts/mobile-deployment/with-apple-bundle.mjs'),
    'utf8'
  );
  assert.match(
    source,
    /MAC_STORE_KEY_STEPS = new Set\(\[\s*'macos-preflight',\s*'macos-upload',\s*'macos-verify',\s*\]\)/u
  );
});
