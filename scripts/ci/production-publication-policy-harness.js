const { execFileSync } = require('node:child_process');
const {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} = require('node:fs');
const { tmpdir } = require('node:os');
const { dirname, join } = require('node:path');
const { repoRoot } = require('./workflow-config-test-helpers.js');
const { testProcessBudget } = require('./test-process-budget.js');

const subprocessTimeout = testProcessBudget(60_000);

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

function fixture(t, policy) {
  const root = mkdtempSync(join(tmpdir(), 'publication-policy-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const file of fixtureFiles) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    copyFileSync(join(repoRoot, file), join(root, file));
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

function planEvents(root, workflows, events) {
  const targets = workflows.map((productionWorkflow) => ({
    productionWorkflow,
  }));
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

function plan(root, workflows, eventName = 'workflow_dispatch') {
  return planEvents(root, workflows, [eventName])[0];
}

function runPolicy(root, workflow, command) {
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
