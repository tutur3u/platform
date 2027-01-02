const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { readWorkflow } = require('./workflow-yaml-test-helper');

const script =
  readWorkflow('pr-checks.yaml').jobs['commit-trailers'].steps.at(-1).run;
const own = { message: 'fix(api): keep one answer', parents: 1 };
const merge = { message: 'Merge main into topic', parents: 2 };

// Runs the workflow step as written, with `gh` answering from files. The
// title answer applies the step's own --jq filter.
function check(t, title, ...pages) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-commits-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = (name, content, mode) =>
    fs.writeFileSync(path.join(directory, name), content, { mode });
  file('pull.json', JSON.stringify({ title }));
  file(
    'commits.json',
    JSON.stringify(
      pages.map((page) =>
        page.map(({ message, parents }) => ({
          commit: { message },
          parents: Array(parents).fill({ sha: 'a' }),
        }))
      )
    )
  );
  file(
    'gh',
    `#!/bin/bash
set -euo pipefail
case "$*" in
  "api repos/o/r/pulls/7 --jq "*) jq -j "$4" "$FIXTURE/pull.json" ;;
  "api --paginate --slurp repos/o/r/pulls/7/commits") cat "$FIXTURE/commits.json" ;;
  *) exit 9 ;;
esac
`,
    0o755
  );
  return spawnSync('bash', ['-c', script], {
    cwd: path.resolve(__dirname, '../..'),
    encoding: 'utf8',
    env: {
      ...process.env,
      FIXTURE: directory,
      GITHUB_REPOSITORY: 'o/r',
      PATH: `${directory}${path.delimiter}${process.env.PATH}`,
      PR: '7',
      RUNNER_TEMP: directory,
    },
  });
}

test('merge commits from main may use any wording', (t) => {
  const result = check(t, 'fix(api): keep one answer', [own, merge]);
  assert.equal(result.status, 0, result.stderr);
});

test('the title and ordinary commits need a Conventional Commit subject', (t) => {
  const title = check(t, 'Keep one answer', [own]);
  assert.equal(title.status, 1);
  assert.match(title.stderr, /PR title 1 requires/u);
  const commit = check(
    t,
    'fix(api): keep one answer',
    [own],
    [{ message: 'Merge main into topic', parents: 1 }]
  );
  assert.equal(commit.status, 1);
  assert.match(commit.stderr, /PR commit 2 requires/u);
});

test('attribution is refused in the title, in commits and in merge commits', (t) => {
  const credit = '\n\nCo-authored-by: Name <name@example.invalid>';
  const title = 'fix(api): keep one answer';
  for (const pages of [
    [[{ ...own, message: own.message + credit }]],
    [[own], [{ ...merge, message: merge.message + credit }]],
  ])
    assert.equal(check(t, title, ...pages).status, 1);
  assert.equal(check(t, 'Generated with Claude Code', [own]).status, 1);
});

test('a pull request without an ordinary commit fails', (t) => {
  assert.equal(check(t, 'fix(api): keep one answer', [merge]).status, 1);
});
