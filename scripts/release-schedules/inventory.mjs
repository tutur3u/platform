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
import { ENROLLED } from '../ci/main-follow-hourly.mjs';
import { checkAutomaticPublicationHold } from '../ci/main-follow-policy-hold.mjs';

export const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
export const INVENTORY_PATH = path.join(
  REPO_ROOT,
  'apps/admin/src/lib/release-schedules/inventory.json'
);
const WEB_TIMER = 'main-follow-driver.yaml';
/**
 * Its releasing job. A run is red when one app failed; if this job still ended
 * well, the timer goes on with the others. The next run looks at the same job.
 */
const WEB_TIMER_JOB = 'tag-and-dispatch';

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
  // Starts, but releases nothing since the React Native app took over.
  'mobile-testflight-review-queue.yaml',
  // Switched off and being retired; it only wrote the changelog.
  'release-please-auto-merge.yaml',
  'release-schedule-status.yaml',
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
 * makes this list fail until it says so too. `also` names further workflows
 * that release the same thing; `title` must still start their run names.
 *
 * A run can end well and release nothing. `step` names the step that hands the
 * release out: only a run in which it succeeded counts as a release. `clock`
 * is the schedule of the release clock on the team's machines, and `clockStep`
 * the step only its runs have. `hold` says that a run held back has a step
 * named "On hold until <time>". `offBetween`: the workflow is switched off
 * between two releases on purpose.
 */
export const OTHER_RELEASES = [
  {
    id: 'npm',
    app: 'npm packages',
    channel: 'npm',
    timer: 'npm-hourly.yaml',
    workflow: 'npm-hourly.yaml',
    live: 'npm',
    // It starts one workflow for each package and does not wait for them.
    note: 'starts_packages',
  },
  {
    id: 'desktop-canary-macos',
    app: 'Tuturuuu Desktop',
    channel: 'canary',
    platform: 'macos-arm64',
    timer: 'desktop-nightly-release.yaml',
    workflow: 'desktop-nightly-release.yaml',
    runs: '^Private Canary from ',
    clockStep: 'Reserve Canary clock slot',
    note: 'canary_check_cadence',
    step: 'Revalidate the offer and replace only the private feed snapshot',
    proof:
      "github.event_name == 'schedule' && vars.CANARY_SCHEDULE_ENABLED == 'true' && vars.CANARY_CLOCK_ENABLED != 'true'",
  },
  {
    id: 'desktop-nightly-macos',
    app: 'Tuturuuu Desktop',
    channel: 'nightly',
    platform: 'macos-arm64',
    // The runs called "(Nightly)" made today's public app under its old name.
    start: 'none',
    note: 'no_automatic',
  },
  {
    id: 'desktop-stable-macos',
    // The verification schedule cannot publish the public feed.
    start: 'hand',
    timer: 'desktop-stable-promotion.yaml',
    app: 'Tuturuuu Desktop',
    channel: 'stable',
    platform: 'macos-arm64',
    workflow: 'desktop-nightly-release.yaml',
    runs: '^Release Tuturuuu from ',
    also: [
      {
        workflow: 'desktop-stable-promotion.yaml',
        title: 'stable-promotion ${{ github.run_id }}',
        runs: '^stable-promotion ',
        publishes: false,
      },
      {
        workflow: 'desktop-stable-one-off.yaml',
        title: 'stable-one-off ${{ inputs.version }} ',
        runs: '^stable-one-off ',
        publishes: false,
      },
      {
        // Going back is no release: the public file then shows the old version.
        workflow: 'desktop-stable-publish.yaml',
        title: 'stable-publication ${{ inputs.mode }} ',
        runs: '^stable-publication publish ',
        publishes: true,
      },
    ],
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
    note: 'windows_not_ready',
  },
  {
    id: 'desktop-stable-linux',
    app: 'Tuturuuu Desktop',
    channel: 'stable',
    platform: 'linux',
    start: 'none',
    note: 'linux_not_ready',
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
    runs: '\\(rn_internal_ios\\)$',
    step: 'Deliver to the internal TestFlight group',
    offBetween: true,
  },
  {
    id: 'mobile-google-play',
    app: 'Tuturuuu Mobile',
    channel: 'google_play',
    platform: 'android',
    project: 'mobile-android',
    workflow: 'mobile-deploy-stores.yaml',
    runs: '\\(rn_internal_android\\)$',
    step: 'Deliver to Google Play internal',
    offBetween: true,
  },
  {
    id: 'easy-testflight',
    app: 'EASY Parent',
    channel: 'testflight',
    platform: 'ios',
    timer: 'easy-parent-app-build.yaml',
    workflow: 'easy-parent-app-build.yaml',
    runs: '\\((?:ship-now|internal) \\d+\\)$',
    step: 'Record the delivered revision',
    hold: true,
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
];

/** Catalog projects that are no app release, or that nobody releases now. */
const NOT_APPS = new Set([
  'database',
  'desktop-beta',
  'mobile-macos',
  'platform',
  // Part of Worlds, Wiki and Meet now.
  'hive',
  'mind',
  'lettin',
  'parley',
]);

/** Repeats the update trials with files signed before; publishes nothing. */
const STABLE_TRIALS = new Set([
  'desktop-stable-place.yaml',
  'desktop-stable-recheck.yaml',
]);

/** Never on the timer: they can reach the database. */
const BY_HAND_ON_PURPOSE = new Set(['cron-control', 'devbox-control']);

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

/** A deploy command that is no dry run, outside comments. */
const PUBLISHES = /^(?!\s*#)(?!.*--dry-run).*\bdeploy --prebuilt\b/mu;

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
    ...(fields.also && {
      also: fields.also.map(({ workflow, runs, publishes, step }) => ({
        workflow,
        runs,
        publishes,
        ...(step && { step }),
      })),
    }),
    step: fields.step ?? null,
    clockStep: fields.clockStep ?? null,
    hold: fields.hold ?? false,
    offBetween: fields.offBetween ?? false,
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
  enrolled = ENROLLED,
  holdOf = checkAutomaticPublicationHold,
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
    // A renamed step would silently turn every release into "nothing released".
    for (const [text, step] of [
      [source, entry.step],
      [source, entry.clockStep],
      ...(entry.also ?? []).map((way) => [
        workflows.get(way.workflow) ?? '',
        way.step,
      ]),
    ])
      if (step) {
        const line = text
          .split('\n')
          .find((one) => /^\s*- name: /u.test(one) && one.includes(step));
        assert.ok(line, `${entry.id}: no step is called "${step}"`);
      }
    if (entry.hold)
      assert.match(
        source,
        /^\s*- name: On hold until \$\{\{/mu,
        `${entry.id}: its workflow does not name the hold`
      );
    for (const { workflow, title } of entry.also ?? [])
      assert.ok(
        workflows.get(workflow)?.includes(`\nrun-name: ${title}`),
        `${entry.id}: ${workflow} is gone or names its runs differently`
      );
    // Read in any case, so that every timer in the repository is accounted for.
    const github = entry.timer ? cron(entry.timer) : null;
    return row({
      ...entry,
      cron: entry.clock ?? github,
      start: entry.start ?? (entry.timer ? 'timer' : 'hand'),
    });
  });

  const stable = new Set([
    ...STABLE_TRIALS,
    ...OTHER_RELEASES.flatMap((entry) =>
      (entry.also ?? []).map(({ workflow }) => workflow)
    ),
  ]);
  for (const file of workflows.keys())
    assert.ok(
      !/^desktop-stable-.+\.ya?ml$/u.test(file) || stable.has(file),
      `${file} can release the stable desktop app: name it in desktop-stable-macos`
    );

  // The timer picks among the enrolled apps only, and a written hold stops it
  // there. Both come from where the driver reads them.
  // With a `name:` of its own GitHub would report the job under that name.
  const job = workflows
    .get(WEB_TIMER)
    ?.split(/^ {2}(?=\S)/mu)
    .find((block) => block.startsWith(`${WEB_TIMER_JOB}:`));
  assert.ok(
    job && !/^ {4}name:/mu.test(job),
    `${WEB_TIMER}: no job is called "${WEB_TIMER_JOB}"`
  );
  const web = targets.map((target) => {
    const timed = target.autoDispatch && enrolled.includes(target.app);
    const onPurpose = BY_HAND_ON_PURPOSE.has(target.app);
    assert.ok(!(timed && onPurpose), `${target.app} is by hand on purpose`);
    const held =
      timed && holdOf(target.app, { sharedWorkflow: target.workflow }).held;
    return row({
      id: `web-${target.app}`,
      app: nameOf(target.app),
      channel: 'web',
      start: timed ? 'timer' : 'hand',
      cron: timed ? cron(WEB_TIMER) : null,
      timer: timed ? WEB_TIMER : null,
      step: timed ? `job:${WEB_TIMER_JOB}` : null,
      workflow: target.workflow,
      lane: target.app,
      follow: timed ? target.app : null,
      note: onPurpose
        ? 'holds_database_access'
        : held
          ? 'policy_held'
          : timed
            ? null
            : 'not_on_timer',
    });
  });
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
        start: external ? 'elsewhere' : publisher ? 'hand' : 'unlisted',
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
    const publishes = PUBLISHES.test(workflows.get(file));
    return [
      row({
        id: `web-${app}`,
        app: nameOf(app),
        channel: 'web',
        start: publishes ? 'hand' : 'unlisted',
        workflow: publishes ? file : null,
        evidence: file,
        lane: app,
        note: publishes ? null : 'build_only',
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
