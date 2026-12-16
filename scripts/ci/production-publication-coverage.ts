import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  productionAppExclusions,
  productionPublicationExemptions,
  productionPublicationPolicy,
} from '../../tuturuuu.ci.ts';
import { findProject } from '../../apps/deploy-coordinator/src/projects.ts';
import { findMainFollowTarget } from '../../apps/deploy-coordinator/src/main-follow-targets.ts';
import { cloudflareProductionTargets } from '../../tuturuuu.ts';
import { CATALOG_BY_APP } from './main-follow-catalog.mjs';
import {
  productionPublicationHold,
  switchboardHold,
} from './production-publication-policy.ts';
import { SERVING_WORKERS } from './serving-workers-apps.mjs';

// Every active production app reports one automatic production route or
// carries a dated, owner-approved exemption. Active apps are the planner
// targets, the production publication policy, the production app exclusions
// and the serving Workers. An app may have more than one live route; the
// report names the first, in precedence order:
// - main-dispatch: the enabled main-follow driver dispatches the app's
//   release workflow for each main SHA and the deploy coordinator admits
//   that dispatch;
// - serving-workers: serving-workers-production.yaml has a publish leg;
// - planner: vercel-production.yaml calls the app's production workflow.
export type ProductionPublicationExemption = {
  reason: string;
  owner: string;
  approvedOn: string;
  // The commit that recorded the decision, or 'none' when no review exists.
  source: string;
};

export type PublicationRoute = 'main-dispatch' | 'serving-workers' | 'planner';

export type AppCoverage = {
  app: string;
  route: PublicationRoute | null;
  gaps: string[];
};

const PLANNER = '.github/workflows/vercel-production.yaml';
const SERVING_WORKFLOW = 'serving-workers-production.yaml';
const SERVING = `.github/workflows/${SERVING_WORKFLOW}`;
const WAVE1_PUBLISHER =
  'uses: ./.github/workflows/wave1-native-production.yaml';
// An owner is a GitHub login or an @org/team handle that can be notified.
// Lane and role labels such as prod-owner name no person, so they are refused
// even though they fit the login shape.
const githubLogin = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;
const githubTeam =
  /^@[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}\/[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const placeholders = new Set(['unassigned', 'none', 'unknown', 'tbd', 'owner']);

export function isNamedOwner(owner: unknown): boolean {
  if (typeof owner !== 'string') return false;
  const lower = owner.toLowerCase();
  if (placeholders.has(lower) || /-(?:owner|lane)$/.test(lower)) return false;
  return githubLogin.test(owner) || githubTeam.test(owner);
}
const isoDate = /^\d{4}-\d{2}-\d{2}$/;

function read(rootDir: string, path: string): string {
  const file = join(rootDir, path);
  return existsSync(file) ? readFileSync(file, 'utf8') : '';
}

function callsWorkflow(caller: string, workflow: string): boolean {
  return caller
    .split('\n')
    .some((line) => line.trim() === `uses: ./.github/workflows/${workflow}`);
}

function hasServingWorkerPublisher(workflow: string, app: string): boolean {
  const jobs = workflow.split('\njobs:\n')[1] ?? '';
  const publish = /^  publish:\n((?: {4}[^\n]*\n|\n)+)/m.exec(jobs + '\n')?.[1];
  if (!publish) return false;
  const needs = /^    needs: \[([^\]]+)\]$/m.exec(publish)?.[1];
  return Boolean(
    new RegExp(`^  build-${app}:$`, 'm').test(jobs) &&
    needs?.split(/,\s*/).includes(`build-${app}`) &&
    callsWorkflow(publish, 'serving-worker-publish.yaml') &&
    publish.includes('fromJSON(needs.plan.outputs.matrix)') &&
    publish.includes('app: ${{ matrix.app }}')
  );
}

function dispatchesRelease(workflow: string): boolean {
  const dispatch = /^  workflow_dispatch:\n((?: {4,}[^\n]*\n|\n)*)/m.exec(
    workflow
  )?.[1];
  return Boolean(dispatch && /^      release:$/m.test(dispatch));
}

function jobBlocks(workflow: string): string[] {
  return (workflow.split('\njobs:\n')[1] ?? '').split(
    /^(?= {2}[^\s#][^:]*:\s*(?:#.*)?$)/m
  );
}

const jobIf = (job: string) => /^ {4}if: (.*)$/m.exec(job)?.[1] ?? '';
const deployingJobs = (workflow: string) =>
  jobBlocks(workflow).filter((job) => /^ {4}environment:/m.test(job));

const RELEASE_REF_CLAUSE =
  "(github.ref == 'refs/heads/main' || startsWith(github.ref, 'refs/tags/release/'))";

// True when the condition holds the release-ref clause with no negation or
// comparison directly around it, parentheses included. A negation of an
// enclosing group such as `!(a || clause)` is not detected.
function admitsReleaseRef(condition: string): boolean {
  for (
    let at = condition.indexOf(RELEASE_REF_CLAUSE);
    at >= 0;
    at = condition.indexOf(RELEASE_REF_CLAUSE, at + 1)
  ) {
    const before = condition.slice(0, at).replace(/[\s(]+$/, '');
    const after = condition
      .slice(at + RELEASE_REF_CLAUSE.length)
      .replace(/^[\s)]+/, '');
    if (!/(?:!|[=!]=)$/.test(before) && !/^[=!]=/.test(after)) return true;
  }
  return false;
}

// A verify-main-reachability gate that does not name refs/heads/production
// refuses the planner's production-ref call, so that call never publishes.
function refusesProductionRef(workflow: string): boolean {
  const gate = jobBlocks(workflow).find((job) =>
    /^ {2}verify-main-reachability:/.test(job)
  );
  return Boolean(gate && !gate.includes('refs/heads/production'));
}

// The main-follow driver dispatches on refs/tags/release/<app>/<sha12>, so
// every job that enters a deployment environment must admit that ref.
function admitsReleaseTag(workflow: string): boolean {
  const deploying = deployingJobs(workflow);
  return (
    deploying.length > 0 &&
    deploying.every((job) => admitsReleaseRef(jobIf(job)))
  );
}

// A called run of the wave-1 publisher publishes only when workflow_call
// declares the release input or a deploying job's single-line condition lacks
// the release-dispatch requirement. Anything this cannot read counts as never
// publishing, so coverage asks for an exemption instead of a planner route.
function calledRunNeverPublishes(publisher: string): boolean {
  const call =
    /^ {2}workflow_call:\n((?: {4,}[^\n]*\n|\n)*)/m.exec(publisher)?.[1] ?? '';
  if (/^ {6}release:(?:\s|$)/m.test(call)) return false;
  return !deployingJobs(publisher).some((job) => {
    const condition = jobIf(job).trim();
    return (
      /^\$\{\{.*\}\}$/.test(condition) &&
      !(
        condition.includes("github.event_name == 'workflow_dispatch'") &&
        condition.includes('inputs.release == true')
      )
    );
  });
}

const DRIVER_CONFIG = 'apps/deploy-coordinator/cloudflare.config.ts';

// The driver publishes nothing while its kill switch is off, so the
// main-dispatch route exists only when the checked-in binding enables it.
export function mainFollowEnabled(rootDir: string): boolean {
  return /^\s*DEPLOY_COORDINATOR_MAIN_FOLLOW_ENABLED: bindings\.text\('true'\),$/m.test(
    read(rootDir, DRIVER_CONFIG)
  );
}

/**
 * Why the main-follow driver cannot publish an app on its own, or undefined
 * when it can: the driver dispatches the app's release workflow on its release
 * tag, that workflow accepts a release dispatch from a release tag, and the
 * coordinator admits a main dispatch of it for the app's production
 * environment.
 */
function mainDispatchGap(rootDir: string, app: string): string | undefined {
  const entry = (CATALOG_BY_APP as Record<string, { workflow: string }>)[app];
  if (!entry) return 'the main-follow driver does not release it';
  if (!mainFollowEnabled(rootDir)) return 'the main-follow driver is disabled';
  const target = findMainFollowTarget(app);
  if (!target?.autoDispatch || target.workflow !== entry.workflow)
    return 'the coordinator main-follow targets do not auto-dispatch its catalog workflow';
  const workflow = read(rootDir, `.github/workflows/${entry.workflow}`);
  if (!dispatchesRelease(workflow))
    return `${entry.workflow} has no release dispatch input`;
  if (!admitsReleaseTag(workflow))
    return `${entry.workflow} does not admit a release-tag dispatch`;
  const admitted = findProject(
    target.coordinatorProject
  )?.workflows.production.some(
    (rule) =>
      typeof rule !== 'string' &&
      rule.allowMainDispatch === true &&
      rule.caller === entry.workflow
  );
  if (!admitted)
    return `the coordinator admits no main dispatch of ${entry.workflow}`;
  return undefined;
}

export function activeProductionApps(): string[] {
  return [
    ...new Set([
      ...cloudflareProductionTargets.map(({ app }) => app),
      ...Object.keys(productionPublicationPolicy),
      ...Object.keys(productionAppExclusions),
      ...Object.keys(SERVING_WORKERS),
    ]),
  ].sort();
}

export function productionPublicationCoverage(
  rootDir: string,
  apps: readonly string[] = activeProductionApps(),
  exemptions: Record<string, unknown> = productionPublicationExemptions
): AppCoverage[] {
  const planner = read(rootDir, PLANNER);
  const servingWorkflow = read(rootDir, SERVING);
  const wave1Publisher = read(
    rootDir,
    '.github/workflows/wave1-native-production.yaml'
  );
  const wave1Apps = new Set(
    Object.keys(
      JSON.parse(read(rootDir, 'scripts/ci/wave1-native-profiles.json')).apps ??
        {}
    )
  );
  return apps.map((app) => {
    const gaps: string[] = [];
    const target = cloudflareProductionTargets.find(
      (entry) => entry.app === app
    );
    // The policy key is the app's own production workflow; a different
    // workflow that builds or releases it is held by its switchboard entry.
    const policyKey = target?.productionWorkflow ?? `${app}-cloudflare.yaml`;
    const catalogWorkflow = (
      CATALOG_BY_APP as Record<string, { workflow: string }>
    )[app]?.workflow;
    const serving = Object.hasOwn(SERVING_WORKERS, app)
      ? (SERVING_WORKERS as Record<string, { buildWorkflow?: string }>)[app]
      : undefined;
    const releaseWorkflow = serving?.buildWorkflow ?? catalogWorkflow;
    const hold =
      productionPublicationHold(policyKey, { automatic: true, exemptions }) ??
      (releaseWorkflow && releaseWorkflow !== policyKey
        ? switchboardHold(releaseWorkflow)
        : undefined);
    if (hold) gaps.push(hold);
    let route: PublicationRoute | null = null;
    const mainDispatch =
      catalogWorkflow && catalogWorkflow !== SERVING_WORKFLOW
        ? mainDispatchGap(rootDir, app)
        : 'the main-follow driver does not release it on its own workflow';
    if (!mainDispatch && !hold) {
      route = 'main-dispatch';
    } else if (serving) {
      if (!hasServingWorkerPublisher(servingWorkflow, app)) {
        gaps.push('serving-workers-production.yaml has no publish matrix leg');
      } else if (!hold) {
        route = 'serving-workers';
      }
    } else if (target) {
      if (mainDispatch) gaps.push(mainDispatch);
      if (!callsWorkflow(planner, target.productionWorkflow)) {
        gaps.push('the planner selects it but has no job that calls it');
      } else if (
        wave1Apps.has(app) &&
        !read(rootDir, `.github/workflows/${target.productionWorkflow}`)
          .split('\n')
          .some((line) => line.trim() === WAVE1_PUBLISHER)
      ) {
        gaps.push('its workflow never calls wave1-native-production.yaml');
      } else if (
        wave1Apps.has(app) &&
        calledRunNeverPublishes(wave1Publisher)
      ) {
        gaps.push(
          'the planner calls wave1-native-production.yaml, and a called run never publishes'
        );
      } else if (
        refusesProductionRef(
          read(rootDir, `.github/workflows/${target.productionWorkflow}`)
        )
      ) {
        gaps.push(
          `${target.productionWorkflow} refuses the planner's production ref before publishing`
        );
      } else if (!hold) {
        route = 'planner';
      }
    } else {
      if (mainDispatch && catalogWorkflow) gaps.push(mainDispatch);
      gaps.push('no automatic production publisher exists');
    }
    return { app, route, gaps: route ? [] : gaps };
  });
}

function isCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !isoDate.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return (
    !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

/**
 * Problems with the exemption records; empty when coverage is complete. The
 * result never depends on the current date: a record fails only when it is
 * missing, unowned, undated or malformed.
 */
export function productionPublicationCoverageProblems({
  rootDir,
  exemptions = productionPublicationExemptions,
  apps,
}: {
  rootDir: string;
  exemptions?: Record<string, unknown>;
  apps?: readonly string[];
}): string[] {
  const problems: string[] = [];
  const coverage = productionPublicationCoverage(rootDir, apps, exemptions);
  const known = new Set(coverage.map(({ app }) => app));
  for (const { app, route, gaps } of coverage) {
    if (!route && !Object.hasOwn(exemptions, app)) {
      problems.push(
        `${app}: excluded from production publication without an exemption (${gaps.join('; ')})`
      );
    }
  }
  for (const [app, value] of Object.entries(exemptions)) {
    if (!known.has(app)) {
      problems.push(`${app}: exemption for an unknown production app`);
      continue;
    }
    const entry = (value ?? {}) as Partial<ProductionPublicationExemption>;
    const keys = Object.keys(entry).sort().join();
    if (keys !== 'approvedOn,owner,reason,source') {
      problems.push(
        `${app}: exemption needs exactly reason, owner, approvedOn and source`
      );
      continue;
    }
    for (const field of ['reason', 'owner', 'source'] as const) {
      const text = entry[field];
      if (typeof text !== 'string' || !text.trim() || /[\r\n]/.test(text))
        problems.push(`${app}: exemption ${field} must be one non-empty line`);
    }
    if (typeof entry.owner === 'string' && !isNamedOwner(entry.owner))
      problems.push(
        `${app}: exemption owner must be a GitHub login or @org/team handle`
      );
    if (
      typeof entry.source === 'string' &&
      entry.source !== 'none' &&
      !/^[a-f0-9]{10,40}$/.test(entry.source)
    )
      problems.push(`${app}: exemption source must be a commit SHA or none`);
    if (!isCalendarDate(entry.approvedOn))
      problems.push(`${app}: exemption approvedOn must be a YYYY-MM-DD date`);
  }
  return problems;
}
