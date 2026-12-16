// The control Worker workflows deploy only from an exact main or release-tag
// release dispatch, behind their own reachability gate, and their PR
// validation never shares the production deploy lock.
const assert = require('node:assert/strict');
const test = require('node:test');
const {
  controlWorkerReleaseLocks,
  workflows,
  context,
  render,
} = require('./protected-workflow-concurrency-helpers.js');

const DEPLOY_CLAUSES = [
  "needs.verify-main-reachability.result == 'success'",
  "github.event_name == 'workflow_dispatch'",
  "(github.ref == 'refs/heads/main' || startsWith(github.ref, 'refs/tags/release/'))",
  "vars.DEPLOY_COORDINATOR_MODE == 'enforce'",
];

for (const file of controlWorkerReleaseLocks) {
  const app = file.replace(/-cloudflare\.yaml$/u, '');
  const prefix = file.replace(/\.yaml$/u, '');

  test(`${file}: deploy runs only from a main or release-tag dispatch`, () => {
    const condition = String(workflows[file].jobs.deploy.if);
    for (const clause of DEPLOY_CLAUSES)
      assert.ok(condition.includes(clause), `${file}: ${clause}`);
    assert.doesNotMatch(condition, /refs\/heads\/production/u, file);
  });

  test(`${file}: PR validation never shares the production deploy lock`, () => {
    const workflow = workflows[file];
    // workflow_call runs inherit the caller's github.workflow, so a literal
    // prefix keeps one caller's called workflows from replacing each other.
    const lockGroup = new RegExp(`^${prefix}-|\\('${prefix}-`, 'u');
    assert.match(workflow.concurrency.group, lockGroup, file);
    assert.notEqual(workflow.concurrency.queue, 'max', file);
    assert.deepEqual(workflow.jobs.deploy.concurrency, {
      group: `${prefix}-production-deploy`,
      'cancel-in-progress': false,
      queue: 'max',
    });
    const pr = context('refs/pull/7/merge', 'a', 1, 'pull_request', 7);
    assert.equal(render(workflow.concurrency['cancel-in-progress'], pr), true);
    for (const ref of [
      'refs/heads/main',
      `refs/tags/release/${app}/${'b'.repeat(12)}`,
    ]) {
      const release = context(ref, 'b', 2, 'workflow_dispatch');
      assert.equal(
        render(workflow.concurrency['cancel-in-progress'], release),
        false,
        ref
      );
      assert.notEqual(
        render(workflow.concurrency.group, pr),
        render(workflow.concurrency.group, release),
        ref
      );
    }
  });
}
