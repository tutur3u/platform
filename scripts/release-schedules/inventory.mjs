// Builds the inventory behind Admin's "Scheduled releases" view from the
// workflow timers, the main-follow registry and the coordinator catalog.
// A timer or publisher that nothing here accounts for is an error, so a new
// schedule cannot be missing from the view without a red test.
//
//   node scripts/release-schedules/inventory.mjs --write
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MAIN_FOLLOW_TARGETS } from '../../apps/deploy-coordinator/src/main-follow-targets.ts';
import {
  PROJECTS,
  WEB_FAMILIES,
} from '../../apps/deploy-coordinator/src/projects.ts';

export const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
export const INVENTORY_PATH = path.join(
  REPO_ROOT,
  'apps/admin/src/lib/release-schedules/inventory.json'
);
const WEB_TIMER = 'main-follow-driver.yaml';

/** Timers that release nothing to anybody: checks, builds and clean-up. */
export const NOT_RELEASES = new Set([
  'actions-storage-report.yaml',
  'app-builds-affected.yaml',
  'ci-reconciler.yaml',
  'desktop-staged-cleanup.yaml',
  'e2e-fixture-smoke-report-only.yaml',
  'e2e-framework-report-only.yaml',
  'e2e-smoke-report-only.yaml',
  'mail-e2e-report-only.yaml',
  'mobile-apple-review.yaml',
  'mobile-build-ios.yaml',
  'mobile-build-macos.yaml',
  'mobile-build-windows.yaml',
  'mobile-e2e-framework-report-only.yaml',
  // Switched off; until it is on, internal uploads are started by hand.
  'mobile-rn-internal-timer.yaml',
  'route-permissions.yaml',
  'security-checks.yaml',
  'security-review-sweep.yaml',
  'security-scan.yaml',
  'upskii-production-e2e.yaml',
]);

/**
 * Releases outside the web registry. `timer` names the workflow whose cron is
 * the schedule; `workflow` is the one whose runs are the attempts. `proof`
 * must still be in the named workflow, so switching a channel on or off there
 * makes this list fail until it says so too.
 */
export const OTHER_RELEASES = [
  {
    id: 'npm',
    app: 'npm packages',
    channel: 'npm',
    timer: 'npm-hourly.yaml',
    workflow: 'npm-hourly.yaml',
    live: 'npm',
  },
  {
    id: 'platform-version',
    app: 'Tuturuuu platform',
    channel: 'changelog',
    timer: 'release-please-auto-merge.yaml',
    workflow: 'release-please-auto-merge.yaml',
  },
  {
    id: 'desktop-canary-macos',
    app: 'Tuturuuu Desktop',
    channel: 'canary',
    platform: 'macos-arm64',
    timer: 'desktop-nightly-release.yaml',
    workflow: 'desktop-nightly-release.yaml',
    runs: '^Private Canary from ',
    // A repository variable decides whether GitHub's timer does anything.
    start: 'clock',
    proof:
      "github.event_name == 'schedule' && vars.CANARY_CLOCK_ENABLED != 'true'",
  },
  {
    id: 'desktop-nightly-macos',
    app: 'Tuturuuu Desktop',
    channel: 'nightly',
    platform: 'macos-arm64',
    workflow: 'desktop-nightly-release.yaml',
    runs: '^Release Tuturuuu \\(Nightly\\) from ',
  },
  {
    id: 'desktop-stable-macos',
    app: 'Tuturuuu Desktop',
    channel: 'stable',
    platform: 'macos-arm64',
    workflow: 'desktop-nightly-release.yaml',
    runs: '^Release Tuturuuu from ',
    live: 'desktop-stable',
  },
  {
    id: 'desktop-dev-macos',
    app: 'Tuturuuu Desktop',
    channel: 'dev',
    platform: 'macos-arm64',
    note: 'local_build',
  },
  {
    id: 'desktop-stable-windows',
    app: 'Tuturuuu Desktop',
    channel: 'stable',
    platform: 'windows',
    start: 'none',
  },
  {
    id: 'desktop-stable-linux',
    app: 'Tuturuuu Desktop',
    channel: 'stable',
    platform: 'linux',
    start: 'none',
  },
  {
    id: 'lumen-stable',
    app: 'Lumen',
    channel: 'stable',
    workflow: 'lumen-release.yaml',
    live: 'lumen',
  },
  {
    id: 'mobile-testflight',
    app: 'Tuturuuu Mobile',
    channel: 'testflight',
    platform: 'ios',
    project: 'mobile-ios',
    workflow: 'mobile-deploy-stores.yaml',
    runs: '\\((?:release|release_ios_internal)\\)$',
    live: 'mobile-ios',
  },
  {
    id: 'mobile-testflight-external',
    app: 'Tuturuuu Mobile',
    channel: 'testflight_external',
    platform: 'ios',
    timer: 'mobile-testflight-review-queue.yaml',
    workflow: 'mobile-testflight-review-queue.yaml',
  },
  {
    id: 'mobile-google-play',
    app: 'Tuturuuu Mobile',
    channel: 'google_play',
    platform: 'android',
    project: 'mobile-android',
    workflow: 'mobile-deploy-stores.yaml',
    runs: '\\(release\\)$',
    live: 'mobile-android',
  },
  {
    id: 'mobile-macos',
    app: 'Tuturuuu Mobile',
    channel: 'testflight',
    platform: 'macos',
    project: 'mobile-macos',
    workflow: 'mobile-deploy-stores.yaml',
    runs: '\\(release\\)$',
  },
  {
    id: 'easy-testflight',
    app: 'EASY Parent',
    channel: 'testflight',
    platform: 'ios',
    timer: 'easy-parent-app-build.yaml',
    workflow: 'easy-parent-app-build.yaml',
    runs: '\\((?:ship-now|internal) \\d+\\)$',
    note: 'hold_unreadable',
  },
  {
    id: 'easy-google-play',
    app: 'EASY Parent',
    channel: 'google_play',
    platform: 'android',
    start: 'off',
    evidence: 'easy-parent-app-build.yaml',
    proof: 'if: ${{ false }}',
  },
  {
    id: 'desktop-beta',
    app: 'Tuturuuu Desktop (old app)',
    channel: 'beta',
    project: 'desktop-beta',
    workflow: 'desktop-beta.yaml',
  },
];

/** Catalog projects that are no app release. */
const NOT_APPS = new Set(['database']);

const cronOf = (source) =>
  [...source.matchAll(/^\s*-\s*cron:\s*(['"])(.+?)\1/gmu)].map((m) => m[2]);

export function readWorkflows(root = REPO_ROOT) {
  const folder = path.join(root, '.github/workflows');
  return new Map(
    readdirSync(folder)
      .filter((file) => /\.ya?ml$/u.test(file))
      .map((file) => [file, readFileSync(path.join(folder, file), 'utf8')])
  );
}

/** "cms-renderer" reads "CMS renderer"; the registries hold ids only. */
const ACRONYMS = new Set(['ai', 'api', 'cms', 'lms', 'sso']);
const nameOf = (id) => {
  const words = id
    .split('-')
    .map((word) => (ACRONYMS.has(word) ? word.toUpperCase() : word))
    .join(' ');
  return words[0].toUpperCase() + words.slice(1);
};

const callerOf = (rule) => (typeof rule === 'string' ? rule : rule.caller);

function row(fields) {
  return {
    id: fields.id,
    app: fields.app,
    channel: fields.channel,
    platform: fields.platform ?? null,
    start: fields.start,
    cron: fields.cron ?? null,
    timer: fields.timer ?? null,
    workflow: fields.workflow ?? null,
    evidence: fields.evidence ?? fields.workflow ?? null,
    runs: fields.runs ?? null,
    lane: fields.lane ?? null,
    follow: fields.follow ?? null,
    live: fields.live ?? null,
    note: fields.note ?? null,
  };
}

export function buildInventory({
  workflows = readWorkflows(),
  targets = MAIN_FOLLOW_TARGETS,
  projects = PROJECTS,
  root = REPO_ROOT,
} = {}) {
  const crons = new Map();
  for (const [file, source] of workflows) {
    const found = cronOf(source);
    const declared = source.match(/^\s*-\s*cron:/gmu)?.length ?? 0;
    assert.equal(found.length, declared, `${file}: a timer could not be read`);
    if (found.length) crons.set(file, found);
  }
  const used = new Set([WEB_TIMER]);
  const cron = (file) => {
    const found = crons.get(file);
    assert.ok(found, `${file} has no timer any more`);
    assert.equal(
      found.length,
      1,
      `${file} has several timers; give each a row`
    );
    used.add(file);
    return found[0];
  };

  const other = OTHER_RELEASES.map((entry) => {
    const source = workflows.get(entry.evidence ?? entry.workflow);
    if (entry.workflow || entry.evidence)
      assert.ok(source, `${entry.id}: its workflow is gone`);
    if (entry.proof)
      assert.ok(
        source.includes(entry.proof),
        `${entry.id}: its switch changed in the workflow`
      );
    return row({
      ...entry,
      cron: entry.timer ? cron(entry.timer) : null,
      start: entry.start ?? (entry.timer ? 'timer' : 'hand'),
    });
  });

  const web = targets.map((target) =>
    row({
      id: `web-${target.app}`,
      app: nameOf(target.app),
      channel: 'web',
      start: target.autoDispatch ? 'timer' : 'hand',
      cron: target.autoDispatch ? cron(WEB_TIMER) : null,
      timer: target.autoDispatch ? WEB_TIMER : null,
      workflow: target.workflow,
      lane: target.app,
      follow: target.autoDispatch ? target.app : null,
    })
  );
  const covered = new Set([
    ...targets.flatMap((target) => [target.app, target.coordinatorProject]),
    ...WEB_FAMILIES.map((family) => `web-${family}`),
    ...OTHER_RELEASES.flatMap((entry) => entry.project ?? []),
    ...NOT_APPS,
  ]);
  const catalog = projects
    .filter((project) => !covered.has(project.id))
    .map((project) => {
      const publisher = project.workflows.production.map(callerOf)[0] ?? null;
      const external = Boolean(project.externalRepository);
      return row({
        id: `web-${project.id}`,
        app: nameOf(project.id),
        channel: project.provider === 'store' ? 'store' : 'web',
        // Another repository's timers cannot be read from here.
        start: external || !publisher ? 'unknown' : 'hand',
        workflow: external ? null : publisher,
        // Nor does its private release state belong in this view.
        lane: external ? null : project.id,
        note: external ? 'other_repository' : publisher ? null : 'no_publisher',
      });
    });
  // Workers with a workflow of their own that no registry knows.
  const known = new Set([...covered, ...projects.map((p) => p.id)]);
  // This workflow builds Admin, which the catalog lists under its own name.
  known.add('infrastructure').add('web').add('meet').add('gateway');
  const unregistered = [...workflows.keys()].sort().flatMap((file) => {
    const app = /^(?!release-)(.+)-cloudflare\.yaml$/u.exec(file)?.[1];
    if (!app || known.has(app)) return [];
    return [
      row({
        id: `web-${app}`,
        app: nameOf(app),
        channel: 'web',
        start: 'unknown',
        evidence: file,
        lane: app,
        note: 'not_registered',
      }),
    ];
  });

  for (const file of crons.keys()) {
    assert.ok(
      used.has(file) !== NOT_RELEASES.has(file),
      `${file} has a timer: give it a row in OTHER_RELEASES or list it in NOT_RELEASES`
    );
  }
  for (const file of NOT_RELEASES)
    assert.ok(crons.has(file), `${file} in NOT_RELEASES has no timer`);

  const packages = [...workflows]
    .filter(([file]) => /^release-.+-package\.yaml$/u.test(file))
    .map(([file, source]) => {
      const manifest = /packages\/[a-z0-9-]+\/package\.json/u.exec(source)?.[0];
      assert.ok(manifest, `${file} names no package`);
      const { name } = JSON.parse(
        readFileSync(path.join(root, manifest), 'utf8')
      );
      return { name };
    })
    // The SDK is the one people know, so the unscoped name leads.
    .sort(
      (a, b) =>
        Number(a.name.startsWith('@')) - Number(b.name.startsWith('@')) ||
        a.name.localeCompare(b.name)
    );

  const rows = [...other, ...web, ...catalog, ...unregistered];
  assert.equal(new Set(rows.map(({ id }) => id)).size, rows.length);
  return { rows, packages };
}

export const serialize = (inventory) =>
  `${JSON.stringify(inventory, null, 2)}\n`;

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  assert.deepEqual(process.argv.slice(2), ['--write'], 'Usage: --write');
  writeFileSync(INVENTORY_PATH, serialize(buildInventory()));
}
