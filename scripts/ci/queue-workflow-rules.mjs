// Rules of main for a changed file that defines a queue verdict or reads one as
// evidence. They establish one thing: under the rules named below, the changed
// definitions of the verdicts are at least as strict as those of main. They run
// nothing and do not judge what a command, script, action or configuration
// does. queue-workflow-proof.mjs lists every change, and its run is green only
// for a confirmed reading of exactly that list.
const workflow = (name) => `.github/workflows/${name}`;
const TEST = workflow('turbo-unit-tests.yaml');
const TYPES = workflow('type-check.yaml');
const PLAN = workflow('ci-plan.yaml');
const AUDIT = workflow('main-queue-audit.yaml');
const PROOF = workflow('queue-workflow-proof.yaml');
const QUEUE_PROOF = 'scripts/ci/queue-test-proof.mjs';
const RECEIPTS = 'scripts/ci/trusted-public-receipts.js';
const COMPARISON = 'scripts/ci/root-queue-comparison.js';

// These files define a verdict or read it as evidence.
export const DECIDING = [
  TEST,
  TYPES,
  PLAN,
  QUEUE_PROOF,
  RECEIPTS,
  COMPARISON,
  'scripts/ci/independent-release-ci.mjs',
  'scripts/ci/land-main.mjs',
];
// These files check the ones above. Both kinds never change together, so a pull
// request is judged by rules that it does not change.
export const CHECKING = [
  AUDIT,
  PROOF,
  'scripts/ci/queue-workflow-gate.mjs',
  'scripts/ci/queue-workflow-proof.mjs',
  'scripts/ci/queue-workflow-rules.mjs',
  'scripts/ci/queue-workflow-yaml.rb',
];
export const PROTECTED = [...DECIDING, ...CHECKING];

// Steps that execute the checks or judge them. `true` holds every named step.
const typeSteps = [
  'Test inline Type Check preflight',
  'Install dependencies',
  'Verify bun.lock is canonical',
  'Build workspace dependencies',
  'Run type check',
  'Report skipped type check',
];
const HELD = {
  [TEST]: {
    'queue-verdict': true,
    build: true,
    'coverage-result': true,
    changes: [
      'Verify checkout at requested commit',
      'Classify complete PR diff; pushes always retain tests',
      'List unit test shards',
    ],
    'root-script-shards': [
      'Check out code',
      'Verify checkout at requested commit',
      'Setup bun',
      'Lint self-hosted runner boundaries',
      'Install dependencies',
      'Verify script-test prerequisites',
      'Run root script shard',
      'Measure root inputs',
    ],
    'root-script-tests': ['Require all root script shards from one plan'],
    'test-shards': ['Install dependencies', 'Test'],
    'test-shards-pr': [
      'Verify checkout at requested commit',
      'Install dependencies',
      'Test',
    ],
  },
  [TYPES]: {
    'queue-verdict': true,
    'type-check': typeSteps,
    'type-check-pr': ['Verify checkout at requested commit', ...typeSteps],
  },
  [PLAN]: { plan: true },
};

// Files outside the protected list that also fix the number of unit test
// shards. Each pattern has to match once and yields the shard numbers.
const range = (last) => count(Number(last) + 1);
const numbers = (text) => text.split(',').map(Number);
const SHARD_PLACES = {
  [RECEIPTS]: [/\[([\d, ]+)\]\.map\(\(n\) => `unit-\$\{n\}`\)/gu, numbers],
  '.github/workflows/codecov.yaml': [
    /process\.env\.SHARDS !== '(\d)'/gu,
    (n) => count(Number(n)),
  ],
  'scripts/ci/unit-coverage-parts.js': [/\/\^\[0-(\d)\]\$\//gu, range],
  'scripts/ci/release-relevant-ci.mjs': [
    /const units = \[([\d, ]+)\]/gu,
    numbers,
  ],
  'scripts/ci/check-completed-validation.js': [
    /const unitShardJobs = \[([\d, ]+)\]/gu,
    numbers,
  ],
  'scripts/ci/public-test-shard.js': [
    /const UNIT_SHARDS = (\d);/gu,
    (n) => count(Number(n)),
  ],
  '.github/workflows/public-merged-main-tests.yaml': [
    /((?:- kind: unit\n\s+shard: \d+\n\s+)+)/gu,
    (text) => [...text.matchAll(/shard: (\d+)/gu)].map((m) => Number(m[1])),
  ],
  'scripts/fleet-ci/shards.js': [
    /const UNIT_SHARDS = (\d);/gu,
    (n) => count(Number(n)),
  ],
};
/** Every file whose text `compare` needs. */
export const READ = [...new Set([...PROTECTED, ...Object.keys(SHARD_PLACES)])];

// The product and its documentation. The checks can execute everything else:
// actions, workflows, scripts, shared packages, root files and the configuration
// of each app. No list of the called files is reliable, so whole folders count,
// and a new folder counts too.
export const PRODUCT =
  /^(?:apps\/[^/]+\/(?:src|app|lib|tests?|public|messages|supabase)(?:\/|$)|(?:apps\/docs|docs|docs-internal|plans)\/.*\.mdx?$)/u;

// Names that change what a later command runs.
const INFLUENCE =
  /\bGITHUB_(?:ENV|PATH)\b|\b(?:BASH_ENV|NODE_OPTIONS|LD_PRELOAD)\b/u;
const SHELL_ENV =
  /^(?:PATH|ENV|BASH_ENV|SHELL|SHELLOPTS|IFS|NODE_OPTIONS|NODE_PATH|LD_\w+|GITHUB_\w+)$/iu;

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const list = (value) => (value === undefined ? [] : [value].flat());
const count = (number) => Array.from({ length: number }, (_, i) => i);
const flat = (text) => String(text).replace(/\s+/gu, ' ').trim();
const label = (step) => step.name ?? step.id ?? step.uses ?? 'unnamed step';

// Every value of main is still there. Additions are allowed.
function contains(next, old) {
  if (Array.isArray(old))
    return (
      Array.isArray(next) && old.every((a) => next.some((b) => same(a, b)))
    );
  if (old && typeof old === 'object')
    return (
      Boolean(next) &&
      typeof next === 'object' &&
      Object.keys(old).every((key) => contains(next[key], old[key]))
    );
  return same(next, old);
}

function addedLines(next, old) {
  const wanted = old.split('\n');
  const added = [];
  for (const line of next.split('\n')) {
    if (line === wanted[0]) wanted.shift();
    else if (line.trim()) added.push(line.trim());
  }
  return wanted.some((line) => line.trim()) ? undefined : added;
}

const shardTerm = (i) => `needs.test-shards-pr.outputs.shard${i} == 'passed'`;

function machines(jobs) {
  const step = jobs.changes?.steps?.find((s) => s.id === 'machines');
  const value = String(step?.env?.MACHINES ?? '');
  return /^[1-9]$/u.test(value) ? Number(value) : undefined;
}

// The verdict of main, written for the number of shards of the candidate.
function verdictFor(expression, shards) {
  const tests = "needs.test-shards-pr.result == 'success'";
  const plain = flat(expression).replace(
    / && needs\.test-shards-pr\.outputs\.shard\d == 'passed'/gu,
    ''
  );
  return plain.replace(tests, () =>
    [tests, ...count(shards).map(shardTerm)].join(' && ')
  );
}

function compareStep(where, next, old, shards, report) {
  const { problem, notice } = report;
  const fixed = ['if', 'id', 'continue-on-error', 'shell', 'working-directory'];
  for (const key of fixed)
    if (!same(next[key], old[key])) problem(`${where} has another \`${key}\``);
  if (next.uses !== old.uses) {
    const [action, pin] = (next.uses ?? '').split('@');
    if (
      action !== old.uses?.split('@')[0] ||
      !/^[a-f0-9]{40}$/u.test(pin ?? '')
    )
      problem(`${where} uses another action`);
    else notice(`${where} uses ${next.uses} instead of ${old.uses}`);
  }
  for (const field of ['env', 'with']) {
    const before = old[field] ?? {};
    const after = next[field] ?? {};
    for (const key of Object.keys(before)) {
      if (key === 'MACHINES') continue;
      const ok =
        key === 'PASSED' && shards
          ? flat(after[key]) === verdictFor(before[key], shards)
          : same(after[key], before[key]);
      if (!ok) problem(`${where} has another \`${field}.${key}\``);
    }
    for (const key of Object.keys(after)) {
      if (key in before) continue;
      if (field === 'env' && SHELL_ENV.test(key))
        problem(`${where} adds \`env.${key}\`, which can change its command`);
      else notice(`${where} adds \`${field}.${key}\``);
    }
  }
  const known = [...fixed, 'name', 'uses', 'env', 'with', 'run'];
  noticeOthers(where, next, old, known, report);
  // The loop bound follows the number of shards. checkShards() verifies it.
  const code = (step) => (step.run ?? '').replace(/\bi < \d\b/gu, 'i < N');
  const added = addedLines(code(next), code(old));
  if (!added) problem(`${where} lost a command`);
  else if (
    added.some((l) => /\bexit\s+0\b|\|\|\s*(?:true|:)|\bset\s+\+/u.test(l))
  )
    problem(`${where} can hide a failure`);
  else if (added.some((l) => INFLUENCE.test(l)))
    problem(`${where} can change what a later step runs`);
  else if (added.length) notice(`${where} adds: ${added.join(' / ')}`);
}

// The verdict job and everything it waits for.
function judged(jobs, held) {
  const found = new Set();
  const visit = (id) => {
    if (found.has(id) || !jobs[id]) return;
    found.add(id);
    list(jobs[id].needs).forEach(visit);
  };
  Object.keys(held).forEach(visit);
  return found;
}

const isHeld = (held, step) => held === true || held?.includes(step.name);

// The order of all steps, and every step that no rule holds.
function compareOrder(where, job, old, held, { problem, notice }) {
  const steps = job.steps ?? [];
  const before = old.steps ?? [];
  const order = (list, other) =>
    list.map(label).filter((name) => other.some((s) => label(s) === name));
  const isOld = (step) => before.some((s) => label(s) === label(step));
  if (!same(order(steps, before), order(before, steps)))
    problem(`${where} repeats its steps or runs them in another order`);
  const last = steps.findLastIndex((step) => isHeld(held, step) && isOld(step));

  for (const [index, step] of steps.entries()) {
    const match = before.find((s) => label(s) === label(step));
    const name = `"${label(step)}"`;
    if (step['continue-on-error'] && !match?.['continue-on-error'])
      problem(`${where} hides a failure of ${name}`);
    if (same(step, match) || (isHeld(held, step) && match)) continue;
    const source = (s) =>
      ['ref', 'repository', 'path'].map((key) => s?.with?.[key]);
    const replaces =
      step.uses?.startsWith('actions/checkout@') &&
      (!match || !same(source(step), source(match)));
    if (index < last && (replaces || INFLUENCE.test(JSON.stringify(step))))
      problem(`${where} ${name} can change what a later judging step runs`);
    else
      notice(
        `${where} ${match ? 'changes' : 'adds'} ${name}${index < last ? ' before a judging step' : ''}`
      );
  }
  for (const step of before)
    if (!isHeld(held, step) && !steps.some((s) => label(s) === label(step)))
      notice(`${where} drops ${label(step)}`);
}

// Keys that no rule reads.
function noticeOthers(where, next, old, known, { notice }) {
  for (const key of new Set([...Object.keys(next), ...Object.keys(old)]))
    if (!known.includes(key) && !same(next[key], old[key]))
      notice(`${where} has another \`${key}\``);
}

function compareJob(file, id, jobs, old, held, shards, report) {
  const { problem, notice } = report;
  const job = jobs[id];
  const where = `${file} job ${id}`;
  if (!job) return problem(`${where} is missing`);
  const before = old ?? {};
  const read = JSON.stringify(jobs).includes(`needs.${id}.result`);
  if (job['continue-on-error'] && !before['continue-on-error'] && (old || read))
    problem(`${where} hides its failure with \`continue-on-error\``);
  if (!old) return notice(`${where} is new`);
  compareOrder(where, job, old, held, report);

  if (!same(job.strategy?.matrix, old.strategy?.matrix))
    problem(`${where} has another matrix`);
  const fixed = ['name', 'uses', 'runs-on', 'container', 'defaults'];
  if (id === 'queue-verdict') fixed.push('if', 'permissions');
  for (const key of fixed)
    if (!same(job[key], old[key])) problem(`${where} has another \`${key}\``);
  if (!contains(list(job.needs), list(old.needs)))
    problem(`${where} no longer waits for every job`);
  for (const key of ['with', 'outputs'])
    if (!contains(job[key] ?? {}, removeShards(old[key])))
      problem(`${where} lost a value of \`${key}\``);
  if (!same(job.if, old.if)) notice(`${where} runs under another condition`);
  for (const key of new Set([
    ...Object.keys(job.env ?? {}),
    ...Object.keys(old.env ?? {}),
  ])) {
    if (same(job.env?.[key], old.env?.[key])) continue;
    if (SHELL_ENV.test(key))
      problem(`${where} changes \`env.${key}\`, which can change its commands`);
    else notice(`${where} changes \`env.${key}\``);
  }

  const known = [...fixed, 'strategy', 'needs', 'with', 'outputs', 'if'];
  known.push('env', 'steps', 'continue-on-error');
  noticeOthers(where, job, old, known, report);

  for (const step of old.steps ?? []) {
    if (!isHeld(held, step)) continue;
    const matches = (job.steps ?? []).filter((s) => label(s) === label(step));
    const at = `${where} step "${label(step)}"`;
    if (matches.length !== 1) problem(`${at} is missing or doubled`);
    else compareStep(at, matches[0], step, shards, report);
  }
}

function removeShards(outputs = {}) {
  return Object.fromEntries(
    Object.entries(outputs).filter(([key]) => !/^shard[0-9]$/u.test(key))
  );
}

function compareWorkflow(file, next, old, report) {
  const { problem } = report;
  for (const key of ['name', 'permissions', 'defaults', 'env'])
    if (!same(next[key], old[key])) problem(`${file} has another \`${key}\``);
  if (!contains(next.on, old.on)) problem(`${file} lost a trigger or output`);
  const held = HELD[file];
  const shards = file === TEST ? machines(next.jobs) : undefined;
  const ids = new Set([...judged(old.jobs, held), ...judged(next.jobs, held)]);
  for (const id of ids)
    compareJob(file, id, next.jobs, old.jobs[id], held[id], shards, report);
  noticeOthers(
    file,
    next,
    old,
    ['name', 'permissions', 'defaults', 'env', 'on', 'jobs'],
    report
  );
  for (const [id, job] of Object.entries(next.jobs)) {
    const before = old.jobs[id];
    if (
      id !== 'queue-verdict' &&
      /queue verdict/iu.test(JSON.stringify([job.name, job.strategy]))
    )
      problem(`${file} job ${id} uses the name of a verdict`);
    if (
      !same(job.permissions, before?.permissions) &&
      /"write/u.test(JSON.stringify(job.permissions))
    )
      problem(`${file} job ${id} has write access`);
    if (!ids.has(id) && !same(job, before))
      report.notice(
        `${file} job ${id} is ${before ? 'changed' : 'new'}. No verdict waits for it.`
      );
  }
}

// One number of shards in the workflow and in everything that reads it.
function checkShards(texts, test, { problem }) {
  const shards = machines(test.jobs);
  if (!shards) return problem(`${TEST} has no readable number of shards`);
  const wanted = count(shards);
  const expect = (ok, place) =>
    ok || problem(`${place} does not match ${shards} unit test shards`);
  for (const id of ['test-shards', 'test-shards-pr']) {
    const outputs = Object.entries(test.jobs[id]?.outputs ?? {}).filter(
      ([key]) => key.startsWith('shard')
    );
    expect(
      same(
        outputs,
        wanted.map((i) => [
          `shard${i}`,
          `\${{ steps.parts.outputs.shard${i} }}`,
        ])
      ),
      `${TEST} job ${id}`
    );
  }
  const build = test.jobs.build?.steps?.find(
    (step) => step.name === 'Require every unit-test shard'
  );
  expect(
    same(build?.run?.match(/\bi < \d\b/gu), [`i < ${shards}`]),
    `${TEST} job build`
  );
  const names = [
    ...(texts[QUEUE_PROOF] ?? '').matchAll(
      /'Unit test shard \((\d+)\)': \['Test'\]/gu
    ),
  ].map((match) => Number(match[1]));
  expect(same(names, wanted), QUEUE_PROOF);
  for (const [path, [pattern, read]] of Object.entries(SHARD_PLACES)) {
    const matches = [...(texts[path] ?? '').matchAll(pattern)];
    expect(matches.length === 1 && same(read(matches[0][1]), wanted), path);
  }
}

// Names that later proofs look up in a finished run.
function checkReaders(next, old, { problem }) {
  const table = (texts) =>
    /const EXECUTED = (\{[\s\S]*?\n\});/u
      .exec(texts[QUEUE_PROOF] ?? '')?.[1]
      .replace(/\n {2}'Unit test shard .*/gu, '');
  if (!table(next) || table(next) !== table(old))
    problem(`${QUEUE_PROOF} requires other jobs or steps`);
  const steps = (texts) =>
    /for \(const step of (\[[\s\S]*?\])\)/u.exec(texts[COMPARISON] ?? '')?.[1];
  if (!steps(next) || steps(next) !== steps(old))
    problem(`${COMPARISON} requires other steps`);
}

function checkAudit(next, old, { problem }) {
  const split = (audit) => {
    const copy = structuredClone(audit);
    const step = copy.jobs?.audit?.steps?.[0];
    const script = step?.with?.script ?? '';
    if (step?.with) step.with.script = '';
    const reasons = [...script.matchAll(/'([A-Z][^'\n]+)'/gu)].map((m) => m[1]);
    return { copy, reasons: new Set(reasons) };
  };
  const [a, b] = [split(next), split(old)];
  if (!same(a.copy, b.copy)) problem(`${AUDIT} changes more than its script`);
  for (const reason of b.reasons)
    if (!a.reasons.has(reason)) problem(`${AUDIT} lost the check "${reason}"`);
}

/**
 * `next` and `old` map every path of READ to its text, or to null when the file
 * is absent. `parse` turns YAML into an object.
 */
export function compare(next, old, parse) {
  const problems = [];
  const notices = [];
  const report = {
    problem: (text) => void problems.push(text),
    notice: (text) => void notices.push(text),
  };
  const changed = PROTECTED.filter((path) => next[path] !== old[path]);
  if (!changed.length) problems.push('No protected file is changed');
  for (const path of changed)
    if (next[path] === null || old[path] === null)
      problems.push(`${path} is added or removed`);
  const deciding = changed.filter((path) => DECIDING.includes(path));
  if (deciding.length && deciding.length < changed.length)
    problems.push(
      `Split the pull request. ${deciding.join(', ')} must not change together with ${changed.filter((path) => CHECKING.includes(path)).join(', ')}`
    );
  if (problems.length) return { changed, problems, notices };

  for (const path of [TEST, TYPES, PLAN])
    if (changed.includes(path))
      compareWorkflow(path, parse(next[path]), parse(old[path]), report);
  if (deciding.length) {
    checkShards(next, parse(next[TEST]), report);
    checkReaders(next, old, report);
  }
  if (changed.includes(AUDIT))
    checkAudit(parse(next[AUDIT]), parse(old[AUDIT]), report);
  if (changed.includes(PROOF)) {
    const [a, b] = [parse(next[PROOF]), parse(old[PROOF])];
    for (const key of ['run-name', 'on', 'permissions', 'env', 'defaults'])
      if (!same(a[key], b[key]))
        report.problem(`${PROOF} has another \`${key}\``);
  }
  if (!deciding.length)
    report.notice(
      'This changes what judges other pull requests. An independent reader has to compare it with the unchanged rules of main before it may land.'
    );
  return { changed, problems, notices };
}
