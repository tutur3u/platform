const { readWorkflow } = require('./workflow-yaml-test-helper');

const { jobs } = readWorkflow('easy-parent-app-build.yaml', { raw: true });
const sha = 'a'.repeat(40);

const evaluate = (condition, context) =>
  Function(
    ...Object.keys(context),
    `return (${condition
      .replace(/^\$\{\{|\}\}$/gu, '')
      .replace(/\b(needs|jobs)\.([\w-]+)/gu, "$1['$2']")
      .replace(/\.([a-z]+-[a-z-]+)/gu, "['$1']")});`
  )(...Object.values(context));

/**
 * The jobs that GitHub runs, in order. A condition without a status function
 * also needs every earlier job in the chain to succeed; a skipped one is not
 * enough.
 */
function runs(
  event,
  inputs = {},
  { fail = [], changed = 'true', attempt = 1 } = {}
) {
  const github = {
    event_name: event,
    ref: 'refs/heads/main',
    repository: 'tutur3u/platform',
    sha,
    run_attempt: attempt,
  };
  const outputs = {
    'check-ci': { should_run: 'true' },
    admit: { main_head: sha },
    allocate: { number: '7' },
    changes: { changed },
    'upload-internal': { delivered: 'success' },
    'upload-staff': { delivered: 'success' },
  };
  const all = {};
  const chain = (name) =>
    [jobs[name].needs ?? []]
      .flat()
      .flatMap((earlier) => [earlier, ...chain(earlier)]);
  for (const [name, job] of Object.entries(jobs)) {
    const needs = Object.fromEntries(
      [job.needs ?? []].flat().map((earlier) => [earlier, all[earlier]])
    );
    const condition = String(job.if ?? 'success()');
    const own = /\b(?:success|always|cancelled|failure)\(\)/u.test(condition);
    const success = () =>
      chain(name).every((earlier) => all[earlier].result === 'success');
    const run =
      (own || success()) &&
      evaluate(condition, {
        github,
        inputs: { platform: null, ...inputs },
        needs,
        success,
        cancelled: () => false,
        always: () => true,
      });
    const result = !run
      ? 'skipped'
      : fail.includes(name)
        ? 'failure'
        : 'success';
    all[name] = {
      result,
      outputs: result === 'success' ? (outputs[name] ?? {}) : {},
    };
  }
  return Object.keys(all).filter((name) => all[name].result !== 'skipped');
}

const file = { build_number: '7', expected_sha: sha };
const shipNow = { platform: 'ship-now', build_number: '', expected_sha: '' };
const ios = [
  'check-ci',
  'admit',
  'compile-ios',
  'compile-simulator',
  'launch-ios',
  'sign-ios',
  'check-ios',
];

module.exports = { evaluate, file, ios, jobs, runs, shipNow };
