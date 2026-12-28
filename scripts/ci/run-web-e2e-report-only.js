const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const {
  ADMISSION_ERROR,
  assertAdmission,
} = require('./hosted-web-e2e-admission');
const { safeFailureSuffix } = require('./secret-safe-diagnostics.js');

const BLOCKING_SMOKE_SPECS = [
  'auth.noauth.spec.ts',
  'tasks-workspace-lifecycle.noauth.spec.ts',
];
const SMOKE_REPORT_RELATIVE_PATH = 'test-results/smoke-results.json';

function normalizeSpecFile(file) {
  if (typeof file !== 'string') return '';
  return file
    .replaceAll('\\', '/')
    .replace(/^\.\//, '')
    .replace(/^apps\/web\//, '')
    .replace(/^e2e\//, '');
}

function collectSuiteSpecOutcomes(suites, outcomes, inheritedFile = '') {
  if (!Array.isArray(suites)) return;
  for (const suite of suites) {
    const file = normalizeSpecFile(suite?.file || inheritedFile);
    if (Array.isArray(suite?.specs)) {
      for (const spec of suite.specs) {
        const specFile = normalizeSpecFile(spec?.file || file);
        if (!specFile) continue;
        const entry = outcomes.get(specFile) ?? { total: 0, failed: 0 };
        const tests = Array.isArray(spec?.tests) ? spec.tests : [];
        for (const t of tests) {
          entry.total += 1;
          const ok =
            t?.status === 'expected' ||
            (t?.status === undefined && spec?.ok === true);
          if (!ok) entry.failed += 1;
        }
        outcomes.set(specFile, entry);
      }
    }
    collectSuiteSpecOutcomes(suite?.suites, outcomes, file);
  }
}

function evaluateSmokeReport(reportPath, blockingSpecs = BLOCKING_SMOKE_SPECS) {
  if (!fs.existsSync(reportPath)) {
    return {
      blockingPassed: false,
      reason: 'missing smoke JSON report',
      missingBlockingSpecs: blockingSpecs.map(normalizeSpecFile),
      failedBlockingSpecs: [],
      failedReportOnlySpecs: [],
    };
  }
  let report;
  try {
    report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
  } catch {
    return {
      blockingPassed: false,
      reason: 'unreadable smoke JSON report',
      missingBlockingSpecs: blockingSpecs.map(normalizeSpecFile),
      failedBlockingSpecs: [],
      failedReportOnlySpecs: [],
    };
  }

  const outcomes = new Map();
  collectSuiteSpecOutcomes(report?.suites, outcomes);
  const blockingSet = new Set(blockingSpecs.map(normalizeSpecFile));
  const missingBlockingSpecs = [];
  const failedBlockingSpecs = [];
  const failedReportOnlySpecs = [];

  for (const spec of blockingSet) {
    const entry = outcomes.get(spec);
    if (!entry || entry.total === 0) {
      missingBlockingSpecs.push(spec);
    } else if (entry.failed > 0) {
      failedBlockingSpecs.push(spec);
    }
  }
  for (const [spec, entry] of outcomes.entries()) {
    if (!blockingSet.has(spec) && entry.failed > 0) {
      failedReportOnlySpecs.push(spec);
    }
  }

  const blockingPassed =
    missingBlockingSpecs.length === 0 && failedBlockingSpecs.length === 0;
  return {
    blockingPassed,
    reason: blockingPassed
      ? 'all blocking smoke specs passed'
      : [
          missingBlockingSpecs.length > 0
            ? `missing blocking specs: ${missingBlockingSpecs.join(', ')}`
            : null,
          failedBlockingSpecs.length > 0
            ? `failed blocking specs: ${failedBlockingSpecs.join(', ')}`
            : null,
        ]
          .filter(Boolean)
          .join('; '),
    missingBlockingSpecs,
    failedBlockingSpecs,
    failedReportOnlySpecs,
  };
}

function plan(env = process.env, home = os.homedir()) {
  assertAdmission(env);
  if (!env.GITHUB_WORKSPACE || !env.RUNNER_TEMP)
    throw new Error('Missing workflow directories');
  const identity = `${env.GITHUB_RUN_ID}-${env.GITHUB_RUN_ATTEMPT}`;
  const project = `ttr-e2e-report-${identity}`;
  return {
    identity,
    project,
    root: env.GITHUB_WORKSPACE,
    lock: path.join(home, '.tuturuuu', 'ci-web-e2e.lock'),
    env: {
      ...env,
      COMPOSE_PROJECT_NAME: project,
      DOCKER_WEB_COMPOSE_PROJECT_NAME: project,
      DOCKER_BACKEND_ENABLED: '0',
      E2E_DOCKER_WEB_CRON_RUNNER_ENABLED: '0',
      DOCKER_WEB_CRON_RUNNER_ENABLED: '0',
      E2E_DOCKER_NATIVE_BUILD: '0',
      E2E_DOCKER_NATIVE_SUPPORT_BUILD: '0',
      E2E_DOCKER_BUILDKIT_PRUNE_AFTER_BUILD: '0',
      E2E_KEEP_DOCKER_STACK: '0',
      E2E_REUSE_LOCAL_REDIS: '0',
      E2E_REUSED_LOCAL_REDIS: '0',
      E2E_DOCKER_REUSE_WEB_IMAGE: '0',
      E2E_DOCKER_REUSE_WEB_IMAGE_SOURCE: '',
      DOCKER_WEB_REUSED_WEB_IMAGE_SOURCE: '',
      DOCKER_WEB_SKIP_BLUE_GREEN_WEB_BUILD: '0',
      DOCKER_WEB_SKIP_BLUE_GREEN_SUPPORT_BUILD: '0',
      PORTLESS_PORT: '1355',
      PORTLESS_STATE_DIR: path.join(env.RUNNER_TEMP, project, 'portless'),
      PLAYWRIGHT_JSON_OUTPUT_NAME: SMOKE_REPORT_RELATIVE_PATH,
    },
  };
}

function argsFor(mode) {
  const common = ['--grep-invert', '@quarantine', '--trace=retain-on-failure'];
  if (mode === 'smoke')
    return [
      ...common,
      '--reporter=line,html,json',
      '--grep',
      '@smoke',
      '--retries=0',
      '--global-timeout=330000',
    ];
  if (mode === 'nightly')
    return [...common, '--reporter=line,html,json', '--global-timeout=2400000'];
  throw new Error('Expected smoke or nightly');
}

function command(p, executable, args, capture = false) {
  return execFileSync(executable, args, {
    cwd: p.root,
    env: p.env,
    encoding: 'utf8',
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    timeout: 180_000,
  });
}

function claim(p, run = command) {
  fs.mkdirSync(path.dirname(p.lock), { recursive: true });
  fs.mkdirSync(p.lock, { mode: 0o700 });
  const config = path.join(p.root, 'apps/database/supabase/config.toml');
  const original = fs.readFileSync(config, 'utf8');
  const projectLine = original.match(/^project_id = "[^"]+"$/m)?.[0];
  const owner = {
    pid: process.pid,
    identity: p.identity,
    root: p.root,
    admitted: false,
    projectLine,
  };
  const ownerFile = path.join(p.lock, 'owner.json');
  fs.writeFileSync(ownerFile, JSON.stringify(owner), { mode: 0o600 });
  try {
    if (!projectLine) throw new Error('Missing local Supabase project id');
    if (run(p, 'docker', ['ps', '-q'], true).trim()) {
      throw new Error(
        'Fleet Docker daemon is busy; refusing to touch existing containers'
      );
    }
    // Fixed local auth origins require these ports. Refuse an existing runtime.
    const ports = [
      1355, 7803, 7809, 7829, 8000, 8001, 8002, 8003, 8004, 8007, 8009,
    ];
    for (const port of ports) {
      try {
        const listeners = run(
          p,
          'lsof',
          ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'],
          true
        );
        if (listeners.trim()) throw new Error(`Fleet port ${port} is busy`);
      } catch (error) {
        // lsof uses exit 1 for no matching listeners; other errors fail closed.
        if (error.status !== 1) throw error;
      }
    }
    fs.writeFileSync(
      config,
      original.replace(projectLine, `project_id = "${p.project}"`)
    );
    owner.admitted = true;
    fs.writeFileSync(ownerFile, JSON.stringify(owner), { mode: 0o600 });
  } catch (error) {
    fs.rmSync(p.lock, { recursive: true });
    throw error;
  }
}

function cleanup(p, run = command) {
  const ownerFile = path.join(p.lock, 'owner.json');
  if (!fs.existsSync(ownerFile)) return;
  const owner = JSON.parse(fs.readFileSync(ownerFile, 'utf8'));
  if (owner.identity !== p.identity || owner.root !== p.root) return;
  try {
    process.kill(owner.pid, 0);
    throw new Error('Run process is still alive; retaining the host lock');
  } catch (error) {
    if (error.code !== 'ESRCH') throw error;
  }
  if (owner.admitted) {
    // Use only this run's compose project and Supabase project. No global prune.
    const envFile = path.join(p.root, 'tmp/e2e/web.env');
    if (fs.existsSync(envFile)) {
      run(p, 'node', [
        'scripts/docker-web.js',
        'down',
        '--mode',
        'prod',
        '--strategy',
        'blue-green',
        '--env-file',
        'tmp/e2e/web.env',
        '--volumes',
      ]);
    }
    run(p, 'bun', ['sb:stop']);
    run(p, 'bunx', ['--no-install', 'portless', 'proxy', 'stop']);
    for (const label of [
      `com.docker.compose.project=${p.project}`,
      `com.supabase.cli.project=${p.project}`,
    ]) {
      if (
        run(
          p,
          'docker',
          ['ps', '-aq', '--filter', `label=${label}`],
          true
        ).trim()
      ) {
        throw new Error('Owned E2E containers remain; retaining the host lock');
      }
    }
    const config = path.join(p.root, 'apps/database/supabase/config.toml');
    fs.writeFileSync(
      config,
      fs
        .readFileSync(config, 'utf8')
        .replace(`project_id = "${p.project}"`, owner.projectLine)
    );
  }
  fs.rmSync(p.lock, { recursive: true });
}

async function main() {
  let phase = 'admission';
  try {
    const p = plan();
    phase = 'checkout validation';
    if (fs.realpathSync(process.cwd()) !== fs.realpathSync(p.root)) {
      throw new Error('Run from the workflow checkout');
    }
    const mode = process.argv[2];
    phase = 'cleanup';
    if (mode === 'cleanup') return cleanup(p);
    phase = 'mode validation';
    const args = argsFor(mode);
    if ((mode === 'nightly') !== (p.env.GITHUB_EVENT_NAME === 'schedule')) {
      throw new Error('Only the scheduled event admits the full suite');
    }
    // Expired quarantine entries stop the run before any provisioning.
    phase = 'quarantine hygiene';
    execFileSync(process.execPath, ['scripts/e2e/hygiene.mjs'], {
      cwd: p.root,
      stdio: 'inherit',
    });
    phase = 'host claim';
    claim(p);
    Object.assign(process.env, p.env);
    phase = 'test run';
    // Deliberately bypass only the paused package alias in this admitted wrapper.
    // Rust, TanStack, the cron runner and all other Docker entrypoints stay paused.
    const { runWebE2E } = require('../run-web-e2e-docker.js');
    const smokeReportPath = path.join(
      p.root,
      'apps/web',
      SMOKE_REPORT_RELATIVE_PATH
    );
    if (mode === 'smoke') {
      fs.rmSync(smokeReportPath, { force: true });
    }
    if (mode === 'nightly') {
      const { nightlyRun } = require('./nightly-result');
      const file = path.join(p.root, 'apps/web/test-results/nightly.json');
      const nightly = nightlyRun(file, p.env.GITHUB_STEP_SUMMARY);
      const stop = require('./nightly-memory').monitor(p.project);
      try {
        await runWebE2E(args, {
          frontend: 'next',
          playwrightArgs: args,
          env: { PLAYWRIGHT_JSON_OUTPUT_FILE: file },
          nightly,
        });
      } finally {
        await stop();
      }
      nightly.finish();
      return;
    }
    let runError = null;
    try {
      await runWebE2E(args, { frontend: 'next', playwrightArgs: args });
    } catch (error) {
      runError = error;
    }
    if (mode === 'smoke') {
      const verdict = evaluateSmokeReport(smokeReportPath);
      if (!verdict.blockingPassed) {
        console.error(`Blocking @smoke gate failed: ${verdict.reason}.`);
        throw runError ?? new Error(verdict.reason);
      }
      if (runError) {
        if (verdict.failedReportOnlySpecs.length === 0) {
          throw runError;
        }
        console.log(
          `::warning title=Non-blocking @smoke spec failed::Report-only smoke specs failed (${verdict.failedReportOnlySpecs.join(', ')}); all blocking smoke specs (${BLOCKING_SMOKE_SPECS.join(', ')}) passed.`
        );
      }
    } else if (runError) {
      throw runError;
    }
  } catch (error) {
    if (phase === 'quarantine hygiene') {
      console.log(
        '::error title=E2E hygiene::Quarantine registry or sync baseline check failed; see scripts/e2e/quarantine.json and scripts/e2e/sync-baseline.json.'
      );
    }
    console.error(
      phase === 'admission' && error?.message === ADMISSION_ERROR
        ? ADMISSION_ERROR
        : `Web E2E ${phase} failed${safeFailureSuffix(error)}.`
    );
    process.exitCode = 1;
  }
}

if (require.main === module) void main();
module.exports = {
  BLOCKING_SMOKE_SPECS,
  plan,
  argsFor,
  claim,
  cleanup,
  evaluateSmokeReport,
};
