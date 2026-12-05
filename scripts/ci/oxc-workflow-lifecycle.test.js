const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const {
  readWorkflowJobBlock,
  repoRoot,
} = require('./workflow-config-test-helpers.js');

const workflow = fs.readFileSync(
  path.join(repoRoot, '.github/workflows/oxc-check.yaml'),
  'utf8'
);

test('overflow notes cannot attach cancelled Oxc checks to a release SHA', () => {
  const triggers = JSON.parse(
    execFileSync(
      'bun',
      [
        '-e',
        'console.log(JSON.stringify(Bun.YAML.parse(await Bun.stdin.text()).on))',
      ],
      { input: workflow, encoding: 'utf8' }
    )
  );
  // Parse the entire node so extra branches cannot hide behind YAML quoting.
  // Protected and generated refs (including overflow notes) still validate on
  // push; other branches validate through the ready-for-ci pull request gate.
  assert.deepEqual(triggers.push, {
    branches: ['main', 'production', 'release-please--branches--**'],
  });
  assert.ok(Object.hasOwn(triggers, 'workflow_dispatch'));
});

test('Oxc preserves canonical and generated commits without branch collisions', () => {
  assert.match(workflow, /group:.*github\.workflow.*github\.ref.*github\.sha/);
  assert.match(
    workflow,
    /github\.ref == 'refs\/heads\/main' \|\| github\.ref == 'refs\/heads\/production'/
  );
  assert.match(
    workflow,
    /cancel-in-progress:.*github\.ref != 'refs\/heads\/main'.*github\.ref != 'refs\/heads\/production'.*!startsWith/
  );
});

test('Release Please owns formatting its generated branches', () => {
  for (const jobName of ['apply-format', 'close-outdated-format-pr']) {
    assert.match(
      readWorkflowJobBlock('oxc-check.yaml', jobName),
      /!startsWith\(github.ref_name, 'release-please--'\)/
    );
  }
  // Generated release commits still receive the same required validation.
  for (const jobName of ['format', 'lint']) {
    assert.doesNotMatch(
      readWorkflowJobBlock('oxc-check.yaml', jobName),
      /if:.*startsWith\(github.ref_name, 'release-please--'\)/
    );
  }
});

test('Oxc format drift publishes an exact repair patch instead of opening a PR', () => {
  // D191b: direct pushes must not spawn repair PRs or bot pushes.
  assert.doesNotMatch(
    workflow,
    /create-pull-request|pulls\.create|gh pr create|createPullRequest/u
  );
  const job = readWorkflowJobBlock('oxc-check.yaml', 'apply-format');
  assert.match(job, /permissions:\n\s+contents: read\n/u);
  assert.doesNotMatch(
    job,
    /contents: write|pull-requests: write|git push|git commit|git config/u
  );
  assert.match(job, /persist-credentials: false/u);
  assert.match(job, /git diff --binary --no-color --no-ext-diff > "\$patch"/u);
  assert.match(
    job,
    /uses: actions\/upload-artifact@[0-9a-f]{40} # v7[\s\S]*name: oxfmt-repair-\$\{\{ github\.sha \}\}/u
  );
  assert.match(job, /retention-days: 7/u);
  assert.match(job, /if-no-files-found: error/u);
  // The run stays red until the pushing owner applies the patch directly.
  assert.match(job, /name: Keep formatting drift red[\s\S]*exit 1/u);
});

test('cancelled or skipped validation cannot publish a misleading PR report', () => {
  const comment = readWorkflowJobBlock('oxc-check.yaml', 'comment');
  assert.match(comment, /!cancelled\(\)/);
  for (const jobName of ['format', 'lint']) {
    assert.ok(
      comment.includes(
        `(needs.${jobName}.result == 'success' || needs.${jobName}.result == 'failure')`
      )
    );
  }
  assert.doesNotMatch(comment, /if: always\(\)/);
});

const shadcnInstallStep = [
  '      - name: Install locked lint dependencies',
  '        run: bash scripts/ci/run-with-backoff.sh bun install --frozen-lockfile --ignore-scripts',
].join('\n');

test('shadcn installs locked dependencies without lifecycle scripts after pinned Oxlint', () => {
  const lint = readWorkflowJobBlock('oxc-check.yaml', 'lint');
  const installIndex = lint.indexOf(shadcnInstallStep + '\n');
  assert.ok(installIndex >= 0);
  assert.match(lint.slice(0, installIndex), /npm install [^\n]+ oxlint@/u);
  assert.match(lint.slice(installIndex), /run: bun run lint:shadcn/u);
});

test('PR-facing Oxc jobs use locked pins without PR-owned binaries or lifecycle scripts', () => {
  const lock = fs.readFileSync(path.join(repoRoot, 'bun.lock'), 'utf8');
  for (const [jobName, tool, args] of [
    ['format', 'oxfmt', '--check .'],
    ['lint', 'oxlint', '--deny-warnings --threads 2 .'],
    ['apply-format', 'oxfmt', '--write .'],
  ]) {
    const locked = new RegExp(`"${tool}": \\["${tool}@([0-9.]+)"`, 'u').exec(
      lock
    )?.[1];
    assert.ok(locked, `bun.lock must resolve ${tool}`);
    const job = readWorkflowJobBlock('oxc-check.yaml', jobName);
    assert.doesNotMatch(
      jobName === 'lint' ? job.replace(shadcnInstallStep + '\n', '') : job,
      /(?:^|["\s])(?:\.\/)?node_modules\/\.bin\/(?:oxfmt|oxlint)|bun install/u
    );
    assert.ok(job.includes(`mktemp -d "$RUNNER_TEMP/${tool}.XXXXXX"`));
    assert.ok(
      job.includes(
        `(cd "$tool_dir" && npm install --no-save --no-package-lock --ignore-scripts --no-audit --no-fund ${tool}@${locked}) &&`
      )
    );
    assert.ok(job.includes(`"$tool_dir/node_modules/.bin/${tool}" ${args}`));
    assert.match(job, /npm_config_ignore_scripts: 'true'/u);
  }
});

test('Oxc workflow prints captured output and preserves the exit code when checks fail', () => {
  const formatJob = readWorkflowJobBlock('oxc-check.yaml', 'format');
  const lintJob = readWorkflowJobBlock('oxc-check.yaml', 'lint');
  for (const job of [formatJob, lintJob]) {
    assert.match(job, /uses: actions\/setup-node@[0-9a-f]{40} # v7\b/u);
    assert.match(job, /node-version: 24/u);
    assert.match(job, /\} 2>&1\n\s+\)\n\s+oxc_exit_code=\$\?/u);
    assert.match(job, /printf '%s\\n' "\$oxc_output"/u);
    assert.match(job, /if \[ "\$oxc_exit_code" -ne 0 \]/u);
    assert.match(job, /exit "\$oxc_exit_code"/u);
    assert.doesNotMatch(job, /total_issues/u);
  }

  assert.doesNotMatch(workflow, /oxcjs\/setup-oxc@v2/u);
});
