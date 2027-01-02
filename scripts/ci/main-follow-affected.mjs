// Main-follow affected-apps resolver.
// Reuses scripts/ci/affected-apps.mjs, tuturuuu.ts (getWorkflowDecision +
// cloudflareProductionTargets), and tuturuuu.ci.ts (ci switchboard,
// productionAppExclusions, productionPublicationPolicy) without forking them.
//
// H1: Supports per-app diffing against each app's liveSha plus durable dirty
// carry-forward, failing open to all admitted apps on config, lockfile,
// workflow, or classifier errors.
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import {
  ci,
  productionAppExclusions,
  productionPublicationPolicy,
} from '../../tuturuuu.ci.ts';
import {
  cloudflareProductionTargets,
  getWorkflowDecision,
} from '../../tuturuuu.ts';
import {
  calculate,
  failSafePath,
  loadExtraEdges,
  loadGraph,
} from './affected-apps.mjs';
import { checkAutomaticPublicationHold } from './main-follow-policy-hold.mjs';
import {
  readExtraWorkspaceEdges,
  readWorkspaceManifests,
} from './workflow-config-core.ts';

// Mirrors autoDispatch: true apps in apps/deploy-coordinator/src/main-follow-targets.ts.
// Pinned by scripts/ci/main-follow-affected.test.mjs.
const CANDIDATE_APPS = [
  // P0
  'roadmap',
  'apps',
  // P1 — Serving Workers
  'admin',
  'contacts',
  'track',
  'learn',
  'teach',
  'nova',
  'tools',
  'lms',
  'ai',
  'git',
  'wiki',
  // P1 — Wave-1 Native
  'calendar',
  'mail',
  'finance',
  'drive',
  // P1 — Tasks
  'tasks',
  // P1 — Satellite Workers
  'chat',
  'cms',
  'docs-app',
  'external',
  'forms',
  'inventory',
  'marketing',
  'pay',
  'rewise',
  'sheets',
  'shortener',
  'slides',
  'storefront',
  'workspace',
  // P2
  'mastermind',
  'coordination',
  'cron-control',
  'devbox-control',
];

export const APP_WORKFLOWS = Object.freeze({
  roadmap: 'serving-workers-production.yaml',
  admin: 'serving-workers-production.yaml',
  contacts: 'serving-workers-production.yaml',
  track: 'serving-workers-production.yaml',
  learn: 'serving-workers-production.yaml',
  teach: 'serving-workers-production.yaml',
  nova: 'serving-workers-production.yaml',
  tools: 'serving-workers-production.yaml',
  lms: 'serving-workers-production.yaml',
  ai: 'serving-workers-production.yaml',
  git: 'serving-workers-production.yaml',
  wiki: 'serving-workers-production.yaml',
  apps: 'wave1-native-production.yaml',
  calendar: 'wave1-native-production.yaml',
  mail: 'wave1-native-production.yaml',
  finance: 'wave1-native-production.yaml',
  drive: 'wave1-native-production.yaml',
  tasks: 'tasks-cloudflare.yaml',
  chat: 'satellite-workers-production.yaml',
  cms: 'satellite-workers-production.yaml',
  'docs-app': 'satellite-workers-production.yaml',
  external: 'satellite-workers-production.yaml',
  forms: 'satellite-workers-production.yaml',
  inventory: 'satellite-workers-production.yaml',
  marketing: 'satellite-workers-production.yaml',
  pay: 'satellite-workers-production.yaml',
  rewise: 'satellite-workers-production.yaml',
  sheets: 'satellite-workers-production.yaml',
  shortener: 'satellite-workers-production.yaml',
  slides: 'satellite-workers-production.yaml',
  storefront: 'satellite-workers-production.yaml',
  workspace: 'satellite-workers-production.yaml',
  mastermind: 'mastermind-cloudflare.yaml',
  coordination: 'coordination-cloudflare.yaml',
  'cron-control': 'cron-control-cloudflare.yaml',
  'devbox-control': 'devbox-control-cloudflare.yaml',
});

// Source-policy admission only (matching production-publication-coverage.ts).
// Runtime automatic publication holds (productionPublicationExemptions +
// switchboard) are enforced dynamically at every runtime entry point:
// computeAffectedMainFollowApps, computePerAppAffectedPlan, runPlanAndEnqueue,
// and executePlannedItems.
function isAdmittedByPolicy(app) {
  if (Object.hasOwn(productionAppExclusions, app)) return false;
  if (
    Object.hasOwn(productionPublicationPolicy, app) &&
    productionPublicationPolicy[app]?.state !== 'admitted'
  ) {
    return false;
  }
  const wf = APP_WORKFLOWS[app];
  if (!wf) return false;
  if (Object.hasOwn(ci, wf) && ci[wf] === false) return false;
  const ownWf = `${app}-cloudflare.yaml`;
  if (Object.hasOwn(ci, ownWf) && ci[ownWf] === false) return false;
  return true;
}

function makeHoldEvaluator(checkHold) {
  const cache = new Map();
  return (app) => {
    if (cache.has(app)) return cache.get(app);
    let out;
    try {
      const res = checkHold(app, { sharedWorkflow: APP_WORKFLOWS[app] });
      if (res && typeof res === 'object' && res.held === false) {
        out = { held: false, reason: null };
      } else {
        out = {
          held: true,
          reason:
            typeof res?.reason === 'string' && res.reason.trim().length > 0
              ? res.reason
              : 'POLICY_UNREADABLE: malformed hold check result',
        };
      }
    } catch (error) {
      out = {
        held: true,
        reason: `POLICY_UNREADABLE: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
    cache.set(app, out);
    return out;
  };
}

export const MAIN_FOLLOW_ADMITTED_APPS = Object.freeze(
  CANDIDATE_APPS.filter(isAdmittedByPolicy)
);

const ADMITTED_SET = new Set(MAIN_FOLLOW_ADMITTED_APPS);
const DOC_EXTENSIONS = new Set(['.md', '.mdx']);

function isGlobalFailOpenPath(file) {
  return (
    failSafePath(file) || file === 'tuturuuu.ts' || file === 'tuturuuu.ci.ts'
  );
}

function classifyChangedFiles(files, rootDir) {
  if (!Array.isArray(files)) {
    return {
      mode: 'all',
      apps: [...MAIN_FOLLOW_ADMITTED_APPS],
      reason: 'changed files unavailable',
    };
  }
  if (files.some(isGlobalFailOpenPath)) {
    return {
      mode: 'all',
      apps: [...MAIN_FOLLOW_ADMITTED_APPS],
      reason: 'global config, lockfile, or workflow change',
    };
  }

  const graph = loadGraph(rootDir);
  const extraEdges = loadExtraEdges();
  const seeds = new Set();

  for (const file of files) {
    const owner = graph.dirs
      .filter((dir) => file.startsWith(`${dir}/`))
      .sort((a, b) => b.length - a.length)[0];
    if (owner) {
      seeds.add(owner);
    } else if (!DOC_EXTENSIONS.has(path.posix.extname(file).toLowerCase())) {
      return {
        mode: 'all',
        apps: [...MAIN_FOLLOW_ADMITTED_APPS],
        reason: `file outside workspace: ${file}`,
      };
    }
    for (const [prefix, dependents] of Object.entries(extraEdges)) {
      if (
        file.startsWith(prefix) ||
        (prefix.endsWith('/') && file === prefix.slice(0, -1))
      ) {
        for (const dep of dependents) seeds.add(dep);
      }
    }
  }

  const affected = new Set(seeds);
  const queue = [...seeds];
  while (queue.length > 0) {
    for (const dependent of graph.dependents.get(queue.shift()) ?? []) {
      if (!affected.has(dependent)) {
        affected.add(dependent);
        queue.push(dependent);
      }
    }
  }

  const selected = new Set();
  for (const dir of affected) {
    if (!dir.startsWith('apps/')) continue;
    const app = dir.slice('apps/'.length);
    if (ADMITTED_SET.has(app)) selected.add(app);
  }

  // Also run tuturuuu.ts getWorkflowDecision for cloudflareProductionTargets
  // so additionalPaths (e.g. mastermind fleet lib, tasks inputs, wave1-) apply.
  const manifests = readWorkspaceManifests(rootDir);
  const extraWorkspaceEdges = readExtraWorkspaceEdges(rootDir);
  for (const target of cloudflareProductionTargets) {
    if (!ADMITTED_SET.has(target.app)) continue;
    const decision = getWorkflowDecision({
      changedFiles: files,
      eventName: 'push',
      extraEdges: extraWorkspaceEdges,
      workflowName: target.productionWorkflow,
      workspaceManifests: manifests,
    });
    if (decision.shouldRun) selected.add(target.app);
  }

  return {
    mode: 'affected',
    apps: MAIN_FOLLOW_ADMITTED_APPS.filter((app) => selected.has(app)),
    reason: files.length
      ? 'workspace and tuturuuu.ts dependency closure'
      : 'no changed files',
  };
}

/**
 * Computes affected admitted apps for a single range or explicit file list.
 * Fails open to `mode: 'all'` on any config/lockfile/workflow change or error,
 * while dynamically excluding apps held by checkHold (failing closed on error).
 */
export function computeAffectedMainFollowApps({
  rootDir = process.cwd(),
  base,
  head = 'HEAD',
  changedFiles,
  checkHold = checkAutomaticPublicationHold,
  log = console.log,
} = {}) {
  const evaluateHold = makeHoldEvaluator(checkHold);
  const filterHeld = (result) => ({
    ...result,
    apps: result.apps.filter((app) => {
      const hold = evaluateHold(app);
      if (hold.held) {
        log(`Skipping ${app} at affected selection: ${hold.reason}`);
        return false;
      }
      return true;
    }),
  });
  try {
    if (Array.isArray(changedFiles)) {
      return filterHeld(classifyChangedFiles(changedFiles, rootDir));
    }
    if (!base) {
      return filterHeld({
        mode: 'all',
        apps: [...MAIN_FOLLOW_ADMITTED_APPS],
        reason: 'base SHA unavailable',
      });
    }
    const calc = calculate({ base, head, cwd: rootDir });
    if (calc.mode === 'all') {
      return filterHeld({
        mode: 'all',
        apps: [...MAIN_FOLLOW_ADMITTED_APPS],
        reason: calc.reason,
      });
    }
    const rawFiles = execFileSync(
      'git',
      [
        '-C',
        rootDir,
        'diff',
        '--name-only',
        '--no-renames',
        '-z',
        `${base}..${head}`,
      ],
      {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        maxBuffer: 1 << 28,
      }
    )
      .split('\0')
      .filter(Boolean);
    return filterHeld(classifyChangedFiles(rawFiles, rootDir));
  } catch (error) {
    return filterHeld({
      mode: 'all',
      apps: [...MAIN_FOLLOW_ADMITTED_APPS],
      reason: `classifier error: ${error instanceof Error ? error.message : String(error)}`,
    });
  }
}

function defaultDiffRange(rootDir) {
  return (base, head) => {
    try {
      return execFileSync(
        'git',
        [
          '-C',
          rootDir,
          'diff',
          '--name-only',
          '--no-renames',
          '-z',
          `${base}..${head}`,
        ],
        {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
          maxBuffer: 1 << 28,
        }
      )
        .split('\0')
        .filter(Boolean);
    } catch {
      return null;
    }
  };
}

/**
 * H1: Computes which admitted apps must be enqueued for `headSha` by diffing
 * EACH app against THAT app's own `liveSha` (grouped by unique base SHA to keep
 * git diffs bounded) and carrying forward every app with `dirty === true`.
 */
export function computePerAppAffectedPlan({
  rootDir = process.cwd(),
  headSha,
  appStates = [],
  diffRange = defaultDiffRange(rootDir),
  checkHold = checkAutomaticPublicationHold,
  log = console.log,
} = {}) {
  const stateByApp = new Map(appStates.map((s) => [s.app, s]));
  const selected = new Set();
  const byBase = new Map();
  const loggedHeld = new Set();

  const evaluateHold = makeHoldEvaluator(checkHold);

  for (const app of stateByApp.keys()) {
    const hold = evaluateHold(app);
    if (hold.held) {
      loggedHeld.add(app);
      log(`Skipping ${app} at plan: ${hold.reason}`);
    }
  }

  for (const app of MAIN_FOLLOW_ADMITTED_APPS) {
    const hold = evaluateHold(app);
    if (hold.held) {
      if (!loggedHeld.has(app)) {
        loggedHeld.add(app);
        log(`Skipping ${app} at plan: ${hold.reason}`);
      }
      continue;
    }
    const state = stateByApp.get(app);
    if (state?.dirty) {
      selected.add(app);
      continue;
    }
    const base = state?.liveSha ?? null;
    if (!base) {
      // No known liveSha -> fail open for this app.
      selected.add(app);
      continue;
    }
    if (base === headSha) continue;
    if (!byBase.has(base)) byBase.set(base, []);
    byBase.get(base).push(app);
  }

  for (const [base, appsAtBase] of byBase.entries()) {
    const files = diffRange(base, headSha);
    if (!Array.isArray(files)) {
      for (const app of appsAtBase) selected.add(app);
      continue;
    }
    const result = classifyChangedFiles(files, rootDir);
    if (result.mode === 'all') {
      for (const app of appsAtBase) selected.add(app);
    } else {
      const hit = new Set(result.apps);
      for (const app of appsAtBase) {
        if (hit.has(app)) selected.add(app);
      }
    }
  }

  return MAIN_FOLLOW_ADMITTED_APPS.filter(
    (app) => selected.has(app) && !loggedHeld.has(app)
  );
}
