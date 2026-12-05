const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { readWorkflow } = require('./workflow-yaml-test-helper');

const workflowsDir = path.resolve(__dirname, '../../.github/workflows');
const source = (file) => fs.readFileSync(path.join(workflowsDir, file), 'utf8');
const expression = (body) => `\${{ ${body} }}`;
const triggers = (workflow) => workflow.on ?? workflow.true;

const classifier = readWorkflow('security-review-classifier.yaml');
const codeql = readWorkflow('codeql.yml');
const checks = readWorkflow('security-checks.yaml');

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

test('security review classifier never touches pull request content', () => {
  assert.deepEqual(Object.keys(triggers(classifier)), ['pull_request_target']);
  for (const type of ['opened', 'synchronize', 'edited', 'unlabeled']) {
    assert.ok(triggers(classifier).pull_request_target.types.includes(type));
  }
  assert.deepEqual(classifier.permissions, { contents: 'read' });
  assert.deepEqual(Object.keys(classifier.jobs), ['classify']);
  const job = classifier.jobs.classify;
  assert.deepEqual(job.permissions, {
    checks: 'write',
    contents: 'read',
    issues: 'write',
    'pull-requests': 'write',
  });
  const [checkout, setupNode, classify, ...rest] = job.steps;
  assert.deepEqual(rest, []);
  assert.match(checkout.uses, /^actions\/checkout@[0-9a-f]{40}$/u);
  assert.equal(
    checkout.with.ref,
    expression('github.event.repository.default_branch')
  );
  assert.equal(checkout.with['persist-credentials'], false);
  assert.deepEqual(checkout.with['sparse-checkout'].trim().split('\n'), [
    'scripts/ci/security-paths.js',
    'scripts/ci/security-review-classification.js',
  ]);
  assert.match(setupNode.uses, /^actions\/setup-node@[0-9a-f]{40}$/u);
  assert.equal(
    classify.run,
    'node scripts/ci/security-review-classification.js'
  );
  const text = source('security-review-classifier.yaml');
  assert.doesNotMatch(text, /secrets\./u);
  assert.doesNotMatch(text, /uses: \.\//u);
  assert.doesNotMatch(
    text,
    /head\.ref|merge_commit_sha|bun install|npm (?:ci|install)/u
  );
  // The head SHA is only data for the check run, never a checkout ref.
  assert.equal(
    classify.env.HEAD_SHA,
    expression('github.event.pull_request.head.sha')
  );
});

test('CodeQL runs on pull requests and protected pushes with the extended suite', () => {
  const on = triggers(codeql);
  // merge_group: see scripts/ci/merge-group-workflow-policy.test.js.
  assert.deepEqual(Object.keys(on).sort(), [
    'merge_group',
    'pull_request',
    'push',
    'workflow_call',
    'workflow_dispatch',
  ]);
  assert.deepEqual(on.push.branches, ['main', 'production']);
  // The only scan timer lives in security-checks.yaml (the review sweep is
  // a separate API-only backstop).
  assert.equal(on.schedule, undefined);
  assert.match(codeql.concurrency.group, /codeql-/u);
  // Protected pushes keep their scan attempts; pull requests can supersede.
  assert.match(
    String(codeql.concurrency['cancel-in-progress']),
    /github\.event_name == 'push' && github\.ref != 'refs\/heads\/main'/u
  );
  assert.match(
    String(codeql.concurrency['cancel-in-progress']),
    /pull_request/u
  );
  const analyze = codeql.jobs.analyze;
  assert.equal(analyze.needs, 'scope');
  assert.equal(
    analyze.strategy.matrix.language,
    expression('fromJSON(needs.scope.outputs.languages)')
  );
  assert.equal(analyze.permissions['security-events'], 'write');
  const [checkout, config, init, run, gate] = analyze.steps;
  assert.equal(checkout.with['persist-credentials'], false);
  // A diff-scoped protected push passes the trusted scope workspace list to
  // CodeQL as a paths filter, for JavaScript/TypeScript only.
  assert.equal(config.id, 'config');
  assert.equal(
    config.if,
    "matrix.language == 'javascript-typescript' && needs.scope.outputs.paths != ''"
  );
  assert.equal(config.env.SCAN_PATHS, '${{ needs.scope.outputs.paths }}');
  assert.match(config.run, /jq -cn --argjson paths "\$SCAN_PATHS"/u);
  // Inline: init rejects a config file outside the workspace.
  assert.equal(init.with.config, '${{ steps.config.outputs.config }}');
  assert.equal(init.with['config-file'], undefined);
  assert.equal(init.with.queries, 'security-extended');
  assert.equal(init.with['build-mode'], 'none');
  assert.match(
    run.with.upload,
    /github\.event_name == 'push' \|\| github\.event_name == 'workflow_dispatch'/u
  );
  assert.match(run.with.upload, /head\.repo\.full_name != github\.repository/u);
  assert.match(run.with.upload, /'never'/u);
  assert.match(run.with.upload, /'always'/u);
  assert.equal(
    gate.if,
    "github.event_name == 'pull_request' || github.event_name == 'merge_group' || ((github.event_name == 'push' || github.event_name == 'workflow_dispatch') && (github.ref == 'refs/heads/main' || github.ref == 'refs/heads/production')) || (github.event_name == 'workflow_dispatch' && startsWith(github.ref, 'refs/heads/release-candidate/'))"
  );
  // The PR merge commit's first parent, the merge group's queue base, or
  // the pre-push SHA on a protected push. A numeric fetch-depth of 0 is falsy in
  // the expression, so full history has to be the string '0'.
  assert.match(String(checkout.with['fetch-depth']), /&& '0' \|\| 2/u);
  assert.match(gate.run, /trusted="HEAD\^1"/u);
  assert.match(gate.run, /trusted="\$PUSH_BEFORE_SHA"/u);
  assert.match(
    gate.run,
    /git merge-base --is-ancestor "\$PUSH_BEFORE_SHA" HEAD/u
  );
  assert.match(
    gate.run,
    /The protected push base commit is missing or invalid/u
  );
  assert.equal(gate.env.PUSH_BEFORE_SHA, '${{ github.event.before }}');
  assert.match(
    gate.run,
    /git show "\$trusted:scripts\/ci\/codeql-new-alerts\.js"/u
  );
  assert.match(gate.env.BASELINE_REF, /default_branch/u);
  const upload = analyze.steps.find(
    (step) => step.name === 'Upload main CodeQL results'
  );
  assert.equal(
    upload.uses,
    'github/codeql-action/upload-sarif@33d7b85da1a04171e211befe2c739303b9a4c066'
  );
  // A path-scoped analysis would close every alert outside its workspaces,
  // so only whole-language main analyses upload.
  assert.equal(
    upload.if,
    "(success() || failure()) && (github.event_name == 'push' || github.event_name == 'workflow_dispatch') && github.ref == 'refs/heads/main' && steps.config.outputs.config == ''"
  );
  assert.equal(upload.with.sarif_file, '${{ runner.temp }}/codeql-sarif');
  assert.equal(upload.with.category, '/language:${{ matrix.language }}');
  assert.equal(analyze.steps.indexOf(upload), analyze.steps.indexOf(gate) + 1);
  assert.equal(analyze.permissions['security-events'], 'write');
  assert.equal(Object.keys(codeql.permissions).join(','), 'contents');
});

test('security checks keep one daily timer and a weekly deep pass', () => {
  const schedules = [classifier, codeql, checks].flatMap(
    (workflow) => triggers(workflow).schedule ?? []
  );
  assert.deepEqual(schedules, [{ cron: '17 2 * * *' }]);
  const mode = checks.jobs.scope.steps.find((step) => step.id === 'mode');
  assert.match(mode.run, /date -u \+%u\)" = 1/u);
  assert.equal(checks.jobs.codeql.uses, './.github/workflows/codeql.yml');
  // A release-candidate dispatch sends codeql=false and runs the diff-scoped
  // codeql.yml on its candidate ref instead (release-candidate-codeql.test.mjs).
  assert.equal(
    checks.jobs.codeql.if,
    "needs.scope.outputs.register == 'true' && (github.event_name != 'workflow_dispatch' || inputs.codeql)"
  );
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
  for (const file of ['security-checks.yaml', 'codeql.yml']) {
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
  for (const file of ['security-checks.yaml', 'codeql.yml']) {
    const text = source(file);
    assert.doesNotMatch(text, /secrets\./u, file);
    assert.doesNotMatch(
      text,
      /bun install|npm (?:ci|install)|pnpm install/u,
      file
    );
  }
  for (const [file, workflow] of [
    ['security-checks.yaml', checks],
    ['codeql.yml', codeql],
  ]) {
    const on = Object.keys(triggers(workflow));
    assert.ok(!on.includes('pull_request_target'), file);
    assert.ok(!on.includes('workflow_run'), file);
    for (const [id, job] of Object.entries(workflow.jobs)) {
      const writes = Object.entries(job.permissions ?? {})
        .filter(([, level]) => level === 'write')
        .map(([scope]) => scope);
      // Code scanning uploads are the only write; fork tokens are read-only.
      assert.deepEqual(
        writes.filter((scope) => scope !== 'security-events'),
        [],
        `${file}:${id}`
      );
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

test('the register job publishes only the redacted register', () => {
  const register = checks.jobs.register;
  assert.equal(
    register.if,
    "always() && needs.scope.outputs.register == 'true'"
  );
  assert.deepEqual(register.permissions, {
    contents: 'read',
    'security-events': 'read',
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
  assert.match(
    mode.run,
    /if \[ "\$EVENT_NAME" = schedule \] \|\| \[ "\$EVENT_NAME" = workflow_dispatch \]; then\n\s+register=true/u
  );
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
  for (const [file, workflow] of [
    ['security-checks.yaml', checks],
    ['codeql.yml', codeql],
  ]) {
    assert.doesNotMatch(source(file), /ci-check\.yml/u, `${file} switchboard`);
    for (const [id, job] of Object.entries(workflow.jobs)) {
      if (job.uses) {
        assert.equal(
          job.uses,
          './.github/workflows/codeql.yml',
          `${file}:${id}`
        );
        continue;
      }
      if (testJobs.has(`${file}/${id}`)) continue;
      // Register-only jobs run on main's schedule (or a dispatch), never for a
      // pull request, so main's own code builds the register.
      if (
        /^always\(\) && needs\.scope\.outputs\.register == 'true'$/u.test(
          job.if ?? ''
        )
      ) {
        continue;
      }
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
// only the three Security review writers may request checks: write.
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
    'security-review-classifier.yaml',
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
