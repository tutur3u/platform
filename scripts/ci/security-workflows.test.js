const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { readWorkflow } = require('./workflow-yaml-test-helper');

const workflowsDir = path.resolve(__dirname, '../../.github/workflows');
const source = (file) => fs.readFileSync(path.join(workflowsDir, file), 'utf8');
const expression = (body) => `\${{ ${body} }}`;
const triggers = (workflow) => workflow.on ?? workflow.true;

const checks = readWorkflow('security-checks.yaml');
const registerGuard =
  "always() && github.ref == 'refs/heads/main' && (github.event_name == 'schedule' || github.event_name == 'workflow_dispatch') && needs.scope.outputs.register == 'true'";

test('dependency audit pins the Bun version and its official linux-x64 archive checksum together', () => {
  assert.deepEqual(
    { version: checks.env.BUN_VERSION, sha256: checks.env.BUN_SHA256 },
    {
      version: '1.4.4',
      sha256:
        'bf8ccbfb2b0b80159e0f9a6d15c55317add8077534dbc6130a3edb52fccb395c',
    },
    'Upgrade both pins from the release SHASUMS256.txt for bun-linux-x64.zip'
  );
});

test('security checks keep one daily timer and a weekly deep pass', () => {
  const schedules = [checks].flatMap(
    (workflow) => triggers(workflow).schedule ?? []
  );
  assert.deepEqual(schedules, [{ cron: '0 2 * * *' }]);
  const mode = checks.jobs.scope.steps.find((step) => step.id === 'mode');
  assert.match(mode.run, /date -u \+%u\)" = 1/u);
});

test('scanner tooling is verified and configured from the trusted base', () => {
  assert.match(checks.env.GITLEAKS_SHA256, /^[0-9a-f]{64}$/u);
  const steps = checks.jobs.secrets.steps;
  const install = steps.find((step) => /gitleaks/u.test(step.name ?? ''));
  assert.match(install.run, /sha256sum --check --strict/u);
  const scan = steps.find((step) => step.name === 'Scan for secrets');
  assert.match(
    scan.run,
    /git show "\$trusted:\.github\/security\/gitleaks\.toml"/u
  );
  assert.match(
    scan.run,
    /git show "\$trusted:scripts\/ci\/security-scan-diff\.js"/u
  );
  assert.match(scan.run, /--redact/u);
  assert.match(scan.run, /--ignore-gitleaks-allow/u);
  // Checkout (pull request) code may only run after the scan, its summary and
  // the register input are final; earlier it could replace the gitleaks binary
  // in RUNNER_TEMP or rewrite the scanned tree.
  const scanIndex = steps.indexOf(scan);
  for (const step of steps.slice(0, scanIndex)) {
    assert.doesNotMatch(
      String(step.run ?? ''),
      /(?:^|\s)(?:node|bun|bunx|npx|python3?|bash|sh)\s+(?:--test\s+)?(?:\.\/)?scripts\//mu,
      `${step.name} runs checkout code before the scan`
    );
    assert.ok(!step.uses?.startsWith('./'), `${step.name} runs a local action`);
  }
  const prove = steps.findIndex(
    (step) => step.name === 'Prove pull requests cannot suppress findings'
  );
  assert.equal(prove, steps.length - 1, 'suppression regression runs last');
  const auditSteps = checks.jobs['dependency-audit'].steps;
  const audit = auditSteps.find(
    (step) => step.name === 'Audit locked dependencies'
  );
  // The verified bun runs by absolute path; nothing from the checkout (local
  // action, setup script or GITHUB_PATH change) runs before the audit.
  assert.match(checks.env.BUN_SHA256, /^[0-9a-f]{64}$/u);
  assert.match(audit.run, /"\$BUN_BIN" audit --json/u);
  assert.doesNotMatch(audit.run, /(?:^|[\s(])bun audit/mu);
  assert.equal(audit.env.BUN_BIN, `${expression('runner.temp')}/bun-bin/bun`);
  for (const step of auditSteps.slice(0, auditSteps.indexOf(audit))) {
    assert.ok(!step.uses?.startsWith('./'), `${step.name} runs a local action`);
    assert.doesNotMatch(
      String(step.run ?? ''),
      /scripts\/|GITHUB_PATH|\.github\//u,
      `${step.name} runs checkout code before the audit`
    );
  }
  const bunInstall = auditSteps.find((step) =>
    /checksum-verified bun/u.test(step.name ?? '')
  );
  assert.match(bunInstall.run, /sha256sum --check --strict/u);
  // No gate ever falls back to the checkout's copy of a trusted helper.
  for (const file of ['security-checks.yaml']) {
    assert.doesNotMatch(source(file), /\bcp\s+scripts\//u, file);
  }
  assert.match(
    audit.run,
    /git show "\$BASE_SHA:scripts\/ci\/security-scan-diff\.js"/u
  );
  const review = checks.jobs['dependency-review'];
  assert.equal(
    review.if,
    "github.event_name == 'pull_request' && needs.scope.outputs.dependencies == 'true'"
  );
  assert.equal(review.steps[0].with['fail-on-severity'], 'high');
});

test('pull request scans run no package scripts and hold no secrets', () => {
  for (const file of ['security-checks.yaml']) {
    const text = source(file);
    assert.doesNotMatch(text, /secrets\./u, file);
    assert.doesNotMatch(
      text,
      /bun install|npm (?:ci|install)|pnpm install/u,
      file
    );
  }
  for (const [file, workflow] of [['security-checks.yaml', checks]]) {
    const on = Object.keys(triggers(workflow));
    assert.ok(!on.includes('pull_request_target'), file);
    assert.ok(!on.includes('workflow_run'), file);
    for (const [id, job] of Object.entries(workflow.jobs)) {
      const writes = Object.entries(job.permissions ?? {})
        .filter(([, level]) => level === 'write')
        .map(([scope]) => scope);
      assert.deepEqual(writes, [], `${file}:${id}`);
      for (const step of job.steps ?? []) {
        if (step.uses?.startsWith('actions/checkout@')) {
          assert.equal(
            step.with?.['persist-credentials'],
            false,
            `${file}:${id}`
          );
        }
      }
    }
  }
});

test('only trusted main runs can read dependency alerts', (t) => {
  const dir = fs.mkdtempSync(
    path.join(require('node:os').tmpdir(), 'register-')
  );
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const outputFile = path.join(dir, 'output');
  assert.equal(checks.jobs.register.if, registerGuard);
  const mode = checks.jobs.scope.steps.find((step) => step.id === 'mode');
  const main = 'refs/heads/main';
  for (const [event, ref, expected] of [
    ['schedule', main, true],
    ['workflow_dispatch', main, true],
    ['workflow_dispatch', 'refs/heads/Main', false],
    ['workflow_dispatch', 'refs/heads/topic', false],
    ['workflow_dispatch', 'refs/tags/main', false],
    ['pull_request', main, false],
    ['merge_group', main, false],
    ['push', main, false],
  ]) {
    fs.writeFileSync(outputFile, '');
    require('node:child_process').execFileSync('bash', ['-c', mode.run], {
      encoding: 'utf8',
      env: {
        EVENT_NAME: event,
        DEEP_INPUT: 'false',
        GITHUB_REF: ref,
        GITHUB_OUTPUT: outputFile,
      },
    });
    assert.deepEqual(
      fs
        .readFileSync(outputFile, 'utf8')
        .split('\n')
        .filter((line) => line.startsWith('register=')),
      ['register=' + expected],
      event + ' ' + ref
    );
  }
});

test('the register job publishes only the redacted register', () => {
  const register = checks.jobs.register;
  assert.equal(register.if, registerGuard);
  assert.deepEqual(register.permissions, {
    contents: 'read',
    'security-events': 'read',
    'vulnerability-alerts': 'read',
  });
  const uploads = Object.values(checks.jobs)
    .flatMap((job) => job.steps ?? [])
    .filter((step) => step.uses?.startsWith('actions/upload-artifact@'));
  assert.deepEqual(
    uploads.map((step) => step.with.path).sort(),
    [
      `${expression('runner.temp')}/definers.json`,
      `${expression('runner.temp')}/register-input/bun-audit.json`,
      `${expression('runner.temp')}/register-input/gitleaks.json`,
      `${expression('runner.temp')}/security-register.json`,
    ].sort()
  );
  const scan = checks.jobs.secrets.steps.find(
    (step) => step.name === 'Scan for secrets'
  );
  assert.match(scan.run, /mode=register/u);
});

test('the register reads reviewed risk acceptances from its trusted checkout', () => {
  // CodeRabbit (register sparse checkout): without the file every acceptance
  // was "unavailable", so an approved acceptance could never apply.
  const register = checks.jobs.register;
  const checkout = register.steps.find((step) =>
    step.uses?.startsWith('actions/checkout@')
  );
  assert.equal(checkout.with.ref, undefined, 'the triggering (main) commit');
  assert.ok(
    checkout.with['sparse-checkout']
      .split('\n')
      .map((line) => line.trim())
      .includes('.github/security/risk-acceptances.json')
  );
  const build = register.steps.find(
    (step) => step.name === 'Build findings register'
  );
  assert.equal(
    build.env.RISK_ACCEPTANCES_FILE,
    '.github/security/risk-acceptances.json'
  );
  // Register runs are schedule/dispatch only: pull request content never
  // supplies the acceptances.
  const mode = checks.jobs.scope.steps.find((step) => step.id === 'mode');
  assert.match(mode.run, /^register=false$/mu);
});

// REV-6456-9: a hostile checkout copy of any switchboard or scope selector
// (for example overflow-notes-ci.js emitting should_run=false) must not be
// able to skip or decide a gate. No security job may call the ci-check
// switchboard or execute a checkout-local script or local action, apart from
// steps that run after their job's verdict is final.
test('no checkout-local selector or helper can skip or decide a security gate', () => {
  const postVerdict = new Set([
    'secrets/Prove pull requests cannot suppress findings',
  ]);
  // Workflow trust boundaries is itself a test run of the change (like unit
  // tests); it gates nothing else and is not a scanner verdict.
  const testJobs = new Set(['security-checks.yaml/workflow-trust']);
  const executes =
    /(?:^|[\s;&|(])(?:node|bun|bunx|npx|python3?|bash|sh)\s+(?:--[\w-]+(?:=\S+)?\s+)*["']?(?:\.\/)?(?:scripts|\.github)\//mu;
  for (const [file, workflow] of [['security-checks.yaml', checks]]) {
    assert.doesNotMatch(source(file), /ci-check\.yml/u, `${file} switchboard`);
    for (const [id, job] of Object.entries(workflow.jobs)) {
      if (job.uses) {
        assert.fail('Unexpected reusable workflow');
      }
      if (testJobs.has(`${file}/${id}`)) continue;
      // Register-only jobs run on main's schedule (or a dispatch), never for a
      // pull request, so main's own code builds the register.
      if (id === 'register' && job.if === registerGuard) continue;
      for (const need of [job.needs ?? []].flat()) {
        assert.ok(workflow.jobs[need], `${file}:${id} needs ${need}`);
      }
      for (const step of job.steps ?? []) {
        if (postVerdict.has(`${id}/${step.name}`)) continue;
        assert.ok(
          !step.uses?.startsWith('./'),
          `${file}:${id}:${step.name} runs a local action`
        );
        assert.doesNotMatch(
          String(step.run ?? ''),
          executes,
          `${file}:${id}:${step.name} executes checkout code`
        );
      }
    }
  }
  for (const id of postVerdict) {
    const [job, name] = id.split('/');
    const steps = checks.jobs[job].steps;
    assert.equal(steps.at(-1).name, name, `${id} must stay the last step`);
  }
});

// CodeRabbit 4360337349: any workflow holding checks: write could post a
// same-named "Security review" check through GITHUB_TOKEN, and every such
// check comes from the shared github-actions app. Until a dedicated GitHub App
// writes the check (a repository-setting decision, see security-cadence.mdx),
// only the two Security review writers may request checks: write.
// Permission grants parsed as YAML (workflow and job level, block or inline
// mappings, quoted values); run: scripts are never inspected.
function permissionScopes(workflow) {
  return [
    ['workflow', workflow.permissions],
    ...Object.entries(workflow.jobs ?? {}).map(([id, job]) => [
      `job ${id}`,
      job.permissions,
    ]),
  ].filter(([, permissions]) => permissions !== undefined);
}

function writesChecks(permissions) {
  if (typeof permissions === 'string') return permissions === 'write-all';
  return (
    permissions !== null &&
    typeof permissions === 'object' &&
    String(permissions.checks ?? '').trim() === 'write'
  );
}

test('only the Security review writers can write check runs', () => {
  const writers = [];
  for (const file of fs.readdirSync(workflowsDir).sort()) {
    if (!/\.ya?ml$/u.test(file)) continue;
    const scopes = permissionScopes(readWorkflow(file));
    for (const [where, permissions] of scopes) {
      assert.notEqual(permissions, 'write-all', `${file} ${where}`);
    }
    if (scopes.some(([, permissions]) => writesChecks(permissions))) {
      writers.push(file);
    }
  }
  assert.deepEqual(writers, [
    'security-review-reclassify.yaml',
    'security-review-sweep.yaml',
  ]);
});

test('the checks: write detector parses YAML forms, not script text', (t) => {
  const os = require('node:os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'checks-detector-'));
  t.after(() => fs.rmSync(dir, { force: true, recursive: true }));
  let count = 0;
  const parse = (yaml) => {
    count += 1;
    const file = path.join(dir, `w${count}.yaml`);
    fs.writeFileSync(file, yaml);
    return readWorkflow(file);
  };
  const writerIn = (yaml) =>
    permissionScopes(parse(yaml)).some(([, permissions]) =>
      writesChecks(permissions)
    );
  assert.equal(writerIn('permissions: { checks: write }\njobs: {}\n'), true);
  assert.equal(
    writerIn("jobs:\n  a:\n    permissions:\n      checks: 'write'\n"),
    true
  );
  assert.equal(writerIn('permissions: write-all\njobs: {}\n'), true);
  assert.equal(
    writerIn(
      'jobs:\n  a:\n    permissions: { contents: read }\n    steps:\n      - run: |\n          echo "checks: write"\n'
    ),
    false
  );
  assert.equal(writerIn('permissions: { checks: read }\njobs: {}\n'), false);
});
