const { execFileSync } = require('node:child_process');
const {
  copyFileSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} = require('node:fs');
const { tmpdir } = require('node:os');
const { dirname, join } = require('node:path');
const { pathToFileURL } = require('node:url');
const { repoRoot } = require('./workflow-config-test-helpers.js');
const { testProcessBudget } = require('./test-process-budget.js');

const subprocessTimeout = testProcessBudget(60_000);
const importedConfigSnapshots = new Map();

const fixtureFiles = [
  'scripts/safe-fs.js',
  'tuturuuu.ts',
  'tuturuuu.ci.ts',
  'scripts/ci/production-publication-policy.ts',
  'scripts/ci/wave1-native-publish.mjs',
  // The real ingress preflight and its imports; never a stub.
  'scripts/ci/wave1-ingress-preflight.mjs',
  'scripts/ci/wave1-ingress-topology.mjs',
  'scripts/ci/wave1-ingress-policies.mjs',
  'scripts/native-cutover/route-pattern.mjs',
  'scripts/wave1-staging/readback-probes.mjs',
  'scripts/ci/wave1-native-emitted-observability.mjs',
  'scripts/ci/wave1-native-script-settings.mjs',
  'scripts/ci/wave1-native-upload-error.mjs',
  'scripts/ci/wave1-native-upload-limits.mjs',
  'scripts/ci/wave1-native-admission.mjs',
  'scripts/ci/wave1-native-attempt.mjs',
  'scripts/ci/wave1-native-profile.mjs',
  'scripts/ci/release-recipe-config.mjs',
  'scripts/ci/wave1-source-admissions.mjs',
  'scripts/ci/wave1-native-profiles.json',
  'scripts/ci/wave1-native-artifact.mjs',
  'scripts/ci/wave1-native-source-maps.mjs',
  'scripts/ci/mail-node-imports.mjs',
  'scripts/ci/mail-node-scopes.mjs',
  'scripts/ci/calendar-native-inventory.mjs',
  'scripts/ci/mobile-build-selection.ts',
  'scripts/ci/production-test-only-paths.ts',
  'scripts/ci/tasks-production-inputs.ts',
  'scripts/ci/mastermind-production-target.ts',
  'scripts/ci/workspace-dependency-closure.ts',
  'scripts/ci/resolve-production-targets.ts',
  'scripts/ci/resolve-changed-files-core.ts',
  'scripts/ci/github-deployment-markers.ts',
  'scripts/ci/workflow-config-core.ts',
];

const mutableFixtureFiles = new Set([
  'tuturuuu.ci.ts',
  'scripts/ci/wave1-native-profiles.json',
]);

function linkOrCopy(source, destination) {
  try {
    linkSync(source, destination);
  } catch {
    copyFileSync(source, destination);
  }
}

function fixture(t, policy) {
  const root = mkdtempSync(join(tmpdir(), 'publication-policy-'));
  t.after(() => {
    importedConfigSnapshots.delete(root);
    rmSync(root, { recursive: true, force: true });
  });
  for (const file of fixtureFiles) {
    const dest = join(root, file);
    mkdirSync(dirname(dest), { recursive: true });
    if (mutableFixtureFiles.has(file)) {
      copyFileSync(join(repoRoot, file), dest);
    } else {
      linkOrCopy(join(repoRoot, file), dest);
    }
  }
  // Fixtures assert publication-policy states, so the deny-list entries for
  // the policy-governed apps are cleared in the fixture copy.
  const exclusionConfig = join(root, 'tuturuuu.ci.ts');
  let exclusionSource = readFileSync(exclusionConfig, 'utf8');
  for (const app of ['meet', 'mail', 'calendar', 'tasks']) {
    exclusionSource = exclusionSource.replace(
      new RegExp(`\\n  ${app}:\\s*'[^']*',`),
      ''
    );
  }
  // Exemption records hold automatic publication; these fixtures assert the
  // source policy alone, so the copy starts without records.
  exclusionSource = exclusionSource.replace(
    /export const productionPublicationExemptions = \{[\s\S]*?\n\} satisfies [^;]+;/,
    'export const productionPublicationExemptions = {};'
  );
  writeFileSync(exclusionConfig, exclusionSource);
  if (policy !== undefined) {
    const config = join(root, 'tuturuuu.ci.ts');
    writeFileSync(
      config,
      readFileSync(config, 'utf8').replace(
        /export const productionPublicationPolicy = [\s\S]*?\} satisfies ProductionPublicationPolicy;\n/,
        `export const productionPublicationPolicy = ${JSON.stringify(policy)};\n`
      )
    );
  }
  return root;
}

function canImportInProcess(root) {
  const currentConfig = readFileSync(join(root, 'tuturuuu.ci.ts'), 'utf8');
  const cached = importedConfigSnapshots.get(root);
  if (cached === undefined) {
    importedConfigSnapshots.set(root, currentConfig);
    return true;
  }
  return cached === currentConfig;
}

async function planEvents(root, workflows, events) {
  const targets = workflows.map((productionWorkflow) => ({
    productionWorkflow,
  }));
  if (canImportInProcess(root)) {
    const prevToken = process.env.GITHUB_TOKEN;
    const prevRepo = process.env.GITHUB_REPOSITORY;
    const prevEventPath = process.env.GITHUB_EVENT_PATH;
    process.env.GITHUB_TOKEN = '';
    process.env.GITHUB_REPOSITORY = '';
    process.env.GITHUB_EVENT_PATH = '';
    try {
      const { resolveProductionTargets } = await import(
        pathToFileURL(join(root, 'scripts/ci/resolve-production-targets.ts'))
          .href
      );
      const out = [];
      for (const eventName of events) {
        out.push(
          await resolveProductionTargets({
            eventName,
            refName: 'production',
            rootDir: root,
            workspaceManifests: [],
            targets,
          })
        );
      }
      return out;
    } finally {
      if (prevToken === undefined) delete process.env.GITHUB_TOKEN;
      else process.env.GITHUB_TOKEN = prevToken;
      if (prevRepo === undefined) delete process.env.GITHUB_REPOSITORY;
      else process.env.GITHUB_REPOSITORY = prevRepo;
      if (prevEventPath === undefined) delete process.env.GITHUB_EVENT_PATH;
      else process.env.GITHUB_EVENT_PATH = prevEventPath;
    }
  }

  const script = `import { resolveProductionTargets } from './scripts/ci/resolve-production-targets.ts';
const targets = ${JSON.stringify(targets)};
const out = [];
for (const eventName of ${JSON.stringify(events)}) {
  out.push(await resolveProductionTargets({
    eventName, refName: 'production', rootDir: ${JSON.stringify(root)}, workspaceManifests: [], targets,
  }));
}
console.log(JSON.stringify(out));`;
  return JSON.parse(
    execFileSync(
      process.execPath,
      ['--experimental-strip-types', '--input-type=module', '--eval', script],
      {
        cwd: root,
        encoding: 'utf8',
        timeout: subprocessTimeout,
        env: {
          ...process.env,
          GITHUB_TOKEN: '',
          GITHUB_REPOSITORY: '',
          GITHUB_EVENT_PATH: '',
        },
      }
    )
  );
}

async function plan(root, workflows, eventName = 'workflow_dispatch') {
  return (await planEvents(root, workflows, [eventName]))[0];
}

async function runPolicy(root, workflow, command) {
  if (!command && canImportInProcess(root)) {
    const { productionPublicationHold } = await import(
      pathToFileURL(join(root, 'scripts/ci/production-publication-policy.ts'))
        .href
    );
    const reason = productionPublicationHold(workflow);
    const message = `${workflow}: ${reason ?? 'publication admitted by source policy'}`;
    return {
      stdout: `${message}\n`,
      output: `allowed=${reason === undefined}\n`,
      summary: `## Production publication policy\n\n${message}\n`,
    };
  }
  const output = join(root, 'output');
  const summary = join(root, 'summary');
  writeFileSync(output, '');
  writeFileSync(summary, '');
  const env = {
    ...process.env,
    GITHUB_OUTPUT: output,
    GITHUB_STEP_SUMMARY: summary,
  };
  const stdout = command
    ? execFileSync('bash', ['-eu', '-c', command], {
        cwd: root,
        env,
        encoding: 'utf8',
        timeout: subprocessTimeout,
      })
    : execFileSync(
        process.execPath,
        ['scripts/ci/production-publication-policy.ts', workflow, summary],
        { cwd: root, env, encoding: 'utf8', timeout: subprocessTimeout }
      );
  return {
    stdout,
    output: readFileSync(output, 'utf8'),
    summary: readFileSync(summary, 'utf8'),
  };
}

// Every app the publication policy protects.
const apps = [
  'lms',
  'chat',
  'cms',
  'cms-renderer',
  'pay',
  'forms',
  'inventory',
  'nova',
  'mind',
  'finance',
  'drive',
  'meet',
  'calendar',
  'mail',
  'apps',
  'workspace',
  'git',
  'whiteboards',
  'shortener',
  'rewise',
  'storefront',
  'mastermind',
  'contacts',
  'roadmap',
  'learn',
  'teach',
  'tools',
  'research',
  'wiki',
  'docs-app',
  'external',
  'playground',
  'slides',
  'sheets',
  'marketing',
  'admin',
  'ai',
  'track',
];

module.exports = {
  apps,
  fixture,
  plan,
  planEvents,
  runPolicy,
  subprocessTimeout,
};
