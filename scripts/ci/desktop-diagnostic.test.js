const assert = require('node:assert/strict');
const test = require('node:test');
const { evaluateExpression } = require('./github-expression-test-helper');
const { readAllWorkflows } = require('./workflow-yaml-test-helper');
const { DESKTOP_DIAGNOSTICS, isDesktopDiagnostic } = require('./pr-label-gate');
const workflows = readAllWorkflows(undefined, { raw: true });
const repo = 'tutur3u/platform';
const label = 'desktop-diagnostic';

test('only the three diagnostic jobs may use the dedicated label', () => {
  assert.deepEqual(DESKTOP_DIAGNOSTICS, {
    'desktop-intel-diagnostic.yaml': 'intel',
    'desktop-linux-diagnostic.yaml': 'package',
    'desktop-windows-diagnostic.yaml': 'build',
  });
  for (const [file, workflow] of Object.entries(workflows)) {
    if (!Object.hasOwn(DESKTOP_DIAGNOSTICS, file)) {
      assert.doesNotMatch(
        JSON.stringify(workflow.jobs),
        /'desktop-diagnostic'/iu,
        file
      );
      continue;
    }
    const id = DESKTOP_DIAGNOSTICS[file];
    const job = workflow.jobs[id];
    assert.ok(isDesktopDiagnostic(file, workflow), file);
    const admits = (head, name) =>
      evaluateExpression(job.if, {
        github: {
          repository: repo,
          event_name: 'pull_request',
          run_attempt: '1',
          event: {
            action: 'labeled',
            label: { name },
            pull_request: {
              draft: false,
              head: { repo: { full_name: head } },
              labels: name ? [{ name }] : [],
            },
          },
        },
      });
    assert.equal(admits(repo, label), true);
    assert.equal(admits('someone/fork', label), false);
    assert.equal(admits(repo, 'ready-for-ci'), false);
    assert.equal(admits(repo, ''), false);
    assert.equal(
      isDesktopDiagnostic('desktop-fourth-diagnostic.yaml', workflow),
      false
    );
    for (const patch of [
      { jobs: { other: job } },
      { jobs: { ...workflow.jobs, other: job } },
      { permissions: { contents: 'write' } },
      { env: { KEY: '${{ secrets.KEY }}' } },
      ...[
        { environment: 'signing' },
        { permissions: { contents: 'write' } },
        { 'timeout-minutes': 90 },
        { if: 'true' },
        { steps: [{ run: 'echo ${{ secrets.KEY }}' }] },
      ].map((change) => ({ jobs: { [id]: { ...job, ...change } } })),
    ])
      assert.equal(isDesktopDiagnostic(file, { ...workflow, ...patch }), false);
  }
});
