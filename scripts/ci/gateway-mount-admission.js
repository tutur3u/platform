const { execFileSync } = require('node:child_process');
const fs = require('node:fs');

// Gateway mounts that the dated standing rule never admits. Each one needs
// its own landed admission commit, cited by full URL on the gateway config's
// usage-allowlist entry in the change that adds its MOUNT_<APP> binding. A
// pull request, a dated standing-rule ref, a short SHA or a placeholder fails.
const COMMIT_ONLY_MOUNT_APPS = Object.freeze(['external', 'playground']);
const LANDED_COMMIT_URL =
  /^https:\/\/github\.com\/tutur3u\/platform\/commit\/[0-9a-f]{40}$/;

// Dated standing rules for gateway mounts. A ref is `<rule>/<app>` and admits
// only an app that its own rule lists, bound to that mount's exact gateway
// config digest, so IRIS-GATEWAY-MOUNT-ADMISSION-20261128/research and
// IRIS-GATEWAY-MOUNT-ADMISSION-20261206/forms both fail.
const GATEWAY_MOUNT_APPS = Object.freeze([
  'forms',
  'chat',
  'git',
  'rewise',
  'cms',
  'ai',
  'inventory',
  'drive',
  'storefront',
  'pay',
  'workspace',
  'worlds',
  'lettin',
  'shortener',
  'mastermind',
  'calendar',
  'colab',
  'track',
  'contacts',
  'finance',
  'mail',
  'tasks',
]);
// Admission rule lines must stay single-line so RULE_LINE matches the added
// entry in ADMISSION_SOURCE diffs.
const freeze = Object.freeze;
const GATEWAY_MOUNT_ADMISSION_RULES = Object.freeze({
  'IRIS-GATEWAY-MOUNT-ADMISSION-20261128': GATEWAY_MOUNT_APPS,
  'IRIS-GATEWAY-MOUNT-ADMISSION-20261206': Object.freeze(['research']),
  // Wiki joins this rule as an IRI-403 lead admission under
  // apex-batch-cutover-all-at-once.
  // oxfmt-ignore
  'IRIS-GATEWAY-MOUNT-ADMISSION-20261216': freeze(['docs', 'sheets', 'slides', 'wiki']),
  // Whiteboards: this admits landing the mount and is not a release approval.
  // A gateway version that serves /whiteboards reaches visitors only after a
  // 0% stage, a signed-in crawl through it with synthetic data that covers a
  // signed-out visitor and a refused non-member, a count of zero workspaces
  // with the handle `whiteboards`, and the release authority's own approval.
  'IRIS-GATEWAY-MOUNT-ADMISSION-20261217': freeze(['whiteboards']),
});
const GATEWAY_MOUNT_DECISIONS = Object.entries(
  GATEWAY_MOUNT_ADMISSION_RULES
).map(([rule, apps]) => ({
  apps: new Set(apps),
  pattern: new RegExp(`^${rule}/(${apps.join('|')})$`),
}));

/** The app a dated standing-rule ref admits, or null for any other text. */
function gatewayMountDecisionApp(decision) {
  if (typeof decision !== 'string') return null;
  for (const { apps, pattern } of GATEWAY_MOUNT_DECISIONS) {
    const match = pattern.exec(decision);
    if (match && apps.has(match[1])) return match[1];
  }
  return null;
}

/** JSONC without comments or trailing commas; string contents are kept. */
function stripJsonc(source) {
  let out = '';
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (char === '"') {
      const start = i;
      for (i++; i < source.length && source[i] !== '"'; i++)
        if (source[i] === '\\') i++;
      out += source.slice(start, i + 1);
    } else if (char === '/' && source[i + 1] === '/') {
      while (i < source.length && source[i] !== '\n') i++;
      out += '\n';
    } else if (char === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2);
      i = end === -1 ? source.length : end + 1;
      out += ' ';
    } else out += char;
  }
  return out.replace(/,(\s*[\]}])/g, '$1');
}

// The deploy CLI strips one leading U+FEFF, then parses the rest as JSONC and
// rejects any config that does not parse. Its parser assigns each member with
// `object[key] = value`, so a `__proto__` member becomes the object's
// prototype and the CLI reads any `services` list under it as live bindings,
// while JSON.parse keeps it as an ordinary property. A config with such a key
// at any depth is refused rather than read, and so are `constructor` and
// `prototype`. A config that does not parse is refused too: every reading
// that disagrees with the CLI's own is a way to hide a binding.
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
/** Added-mount entry for a gateway config that is refused outright. */
const UNSAFE_GATEWAY_CONFIG = Symbol('unsafe gateway config');

const MOUNT_BINDING = /^MOUNT_([A-Z][A-Z0-9_]*)$/;
const mountApp = (name) => name.toLowerCase().replaceAll('_', '-');
const BINDING_NAME = /"binding"\s*:\s*"([^"\\]*)"/g;

/**
 * One reading of a gateway config: the app names of its `MOUNT_<APP>` service
 * bindings, the names of its other service bindings (the top-level and
 * per-environment `services` lists) and whether the config must be refused.
 * Comments are removed first. A config that does not parse is refused, and
 * its bindings are still scanned from the comment-free text so a report can
 * name them.
 */
function readGatewayConfig(source) {
  const text = stripJsonc(String(source ?? '').replace(/^\uFEFF/, ''));
  const mounts = new Set();
  const others = new Set();
  const add = (name) => {
    const match = MOUNT_BINDING.exec(name);
    if (match) mounts.add(mountApp(match[1]));
    else others.add(name);
  };
  let config;
  let unsafe = false;
  try {
    config = JSON.parse(text || '{}', (key, value) => {
      if (UNSAFE_KEYS.has(key)) unsafe = true;
      return value;
    });
  } catch {
    for (const [, name] of text.matchAll(BINDING_NAME)) add(name);
    return { mounts, others, unsafe: true };
  }
  const lists = [
    config?.services,
    ...Object.values(config?.env ?? {}).map((env) => env?.services),
  ];
  for (const list of lists)
    for (const service of Array.isArray(list) ? list : [])
      add(String(service?.binding ?? ''));
  return { mounts, others, unsafe };
}

/** Whether a gateway config must be refused: an unsafe key, or no parse. */
function hasUnsafeConfigKey(source) {
  return readGatewayConfig(source).unsafe;
}

/** App names of the `MOUNT_<APP>` service bindings in a gateway config. */
function gatewayMountBindings(source) {
  return readGatewayConfig(source).mounts;
}

/**
 * Apps whose `MOUNT_<APP>` gateway binding is in `current` but not `base`,
 * plus UNSAFE_GATEWAY_CONFIG when `current` must be refused. The marker never
 * throws, so the caller cannot mistake it for a missing base.
 */
function addedGatewayMounts(base, current) {
  const before = gatewayMountBindings(base);
  const { mounts, unsafe } = readGatewayConfig(current);
  const added = [...mounts].filter((app) => !before.has(app));
  return unsafe ? [...added, UNSAFE_GATEWAY_CONFIG] : added;
}

/**
 * Service bindings other than `MOUNT_<APP>` that are in `current` but not
 * `base`. Such a binding reaches a Worker outside the mount path list, so it
 * never passes through the mount admission rules above.
 */
function addedGatewayServiceBindings(base, current) {
  const before = readGatewayConfig(base).others;
  return [...readGatewayConfig(current).others].filter(
    (name) => !before.has(name)
  );
}

/**
 * Problems for added non-mount service bindings: each needs the gateway
 * config's decision to be a landed commit URL whose commit is an ancestor of
 * the pre-change base. `readCommitPatch(sha)` throws for any other commit.
 */
function serviceBindingAdmissionProblems(
  configPath,
  allowlist,
  bindingsAdded = [],
  readCommitPatch
) {
  if (bindingsAdded.length === 0) return [];
  const decision = allowlist.files?.[configPath]?.admitted?.decision ?? '';
  const names = bindingsAdded.join(', ');
  if (!LANDED_COMMIT_URL.test(decision))
    return [`${configPath}: ${names} needs a landed admission commit URL`];
  try {
    readCommitPatch(decision.slice(-40));
    return [];
  } catch {
    return [
      `${configPath}: ${names} cites ${decision.slice(-40)}, which is not a landed commit on the base`,
    ];
  }
}

/** Every gateway admission problem for one allowlist transition. */
function gatewayAdmissionProblems(
  configPath,
  allowlist,
  { mountsAdded, bindingsAdded, readCommitPatch }
) {
  return [
    ...commitOnlyMountProblems(configPath, allowlist, mountsAdded),
    ...datedMountRefProblems(configPath, allowlist, mountsAdded),
    ...admissionCommitProblems(
      configPath,
      allowlist,
      mountsAdded,
      readCommitPatch
    ),
    ...serviceBindingAdmissionProblems(
      configPath,
      allowlist,
      bindingsAdded,
      readCommitPatch
    ),
  ];
}

/** What a change adds to the gateway config, for the allowlist transition. */
function gatewayConfigAdditions(base, current) {
  return {
    mountsAdded: addedGatewayMounts(base, current),
    bindingsAdded: addedGatewayServiceBindings(base, current),
  };
}

/**
 * Problems for commit-only mounts the change adds without a landed commit
 * URL, and for a gateway config that is refused outright, whatever its decision.
 */
function commitOnlyMountProblems(configPath, allowlist, mountsAdded = []) {
  const decision = allowlist.files?.[configPath]?.admitted?.decision;
  const unsafe = mountsAdded.includes(UNSAFE_GATEWAY_CONFIG)
    ? [
        `${configPath}: __proto__, constructor and prototype keys and unparsed configs are refused; the deploy CLI reads bindings through them`,
      ]
    : [];
  return mountsAdded
    .filter((app) => COMMIT_ONLY_MOUNT_APPS.includes(app))
    .filter((app) => !LANDED_COMMIT_URL.test(decision ?? ''))
    .map(
      (app) =>
        `${configPath}: the /${app} mount needs its landed admission commit URL`
    )
    .concat(unsafe);
}

/**
 * Problems when the gateway config uses a dated standing-rule ref
 * (`<rule>/<app>`) and the change adds any mount outside COMMIT_ONLY_MOUNT_APPS
 * that does not equal that ref's app, or adds more than one such mount.
 * One dated standing-rule entry admits exactly one app.
 */
function datedMountRefProblems(configPath, allowlist, mountsAdded = []) {
  const decision = allowlist.files?.[configPath]?.admitted?.decision;
  const decisionApp = gatewayMountDecisionApp(decision);
  if (decisionApp === null) return [];
  const addedApps = mountsAdded.filter(
    (app) => typeof app === 'string' && !COMMIT_ONLY_MOUNT_APPS.includes(app)
  );
  if (addedApps.length === 0) return [];
  const problems = [];
  if (addedApps.length > 1)
    problems.push(
      `${configPath}: ${decision} admits only one mount (/${decisionApp}), not ${addedApps.map((app) => `/${app}`).join(', ')}`
    );
  for (const app of addedApps)
    if (app !== decisionApp)
      problems.push(
        `${configPath}: ${decision} admits only /${decisionApp}, not /${app}`
      );
  return problems;
}

/** The file whose history holds the dated gateway mount rules. */
const ADMISSION_SOURCE = 'scripts/ci/gateway-mount-admission.js';
// Admission rule lines in ADMISSION_SOURCE must stay single-line so RULE_LINE
// matches the added `+` line cleanly.
const RULE_LINE = /^\+\s*'(IRIS-GATEWAY-MOUNT-ADMISSION-\d{8})'\s*:(.*)$/u;
const FULL_SHA = /^[0-9a-f]{40}$/u;
const ZERO_SHA = /^0{40}$/u;

/**
 * Problems for added mounts outside the commit-only list whose gateway
 * decision is a commit URL: the cited commit must add, in ADMISSION_SOURCE, a
 * dated rule line that names the app. `readCommitPatch(sha)` returns that
 * commit's patch for ADMISSION_SOURCE and throws when the commit is missing,
 * so an unreadable commit fails rather than passing.
 */
function admissionCommitProblems(
  configPath,
  allowlist,
  mountsAdded = [],
  readCommitPatch
) {
  const decision = allowlist.files?.[configPath]?.admitted?.decision ?? '';
  if (!LANDED_COMMIT_URL.test(decision)) return [];
  const sha = decision.slice(-40);
  const problems = [];
  for (const app of mountsAdded) {
    // The unsafe-config marker is not an app; commitOnlyMountProblems reports it.
    if (typeof app !== 'string' || COMMIT_ONLY_MOUNT_APPS.includes(app))
      continue;
    let patch;
    try {
      patch = String(readCommitPatch(sha));
    } catch {
      problems.push(
        `${configPath}: cannot read admission commit ${sha} for the /${app} mount`
      );
      continue;
    }
    const named = patch.split('\n').some((line) => {
      const match = RULE_LINE.exec(line);
      return (
        match !== null &&
        GATEWAY_MOUNT_ADMISSION_RULES[match[1]]?.includes(app) === true &&
        match[2].includes(`'${app}'`)
      );
    });
    if (!named)
      problems.push(
        `${configPath}: commit ${sha} does not add a dated rule naming ${app}`
      );
  }
  return problems;
}

/**
 * Resolves the pre-change base commit in CI from `GITHUB_EVENT_PATH` by
 * GitHub event type, with no `HEAD^1` fallback anywhere:
 * 1. `pull_request` / `pull_request_target` (any action, including
 *    `synchronize`): `pull_request.base.sha` (never `before`, which is the
 *    previous PR head on `synchronize`).
 * 2. `merge_group`: `merge_group.base_sha`.
 * 3. `push` to the default branch (`refs/heads/<default>`): `before`, which
 *    must be a non-zero 40-hex commit present in the checkout.
 * 4. `push` to any other branch (including `release-please--branches--**`
 *    force-pushes) and `workflow_dispatch`: `git merge-base HEAD
 *    origin/<default>` (default branch from `event.repository.default_branch`,
 *    falling back to `main`), verified as an ancestor of `origin/<default>`.
 * 5. Missing/unreadable event file or unknown event: fails closed.
 */
function resolveGuardBase({
  git,
  env = process.env,
  readFile = fs.readFileSync,
}) {
  if (!env.GITHUB_EVENT_PATH)
    throw new Error('missing GITHUB_EVENT_PATH for CI base resolution');
  let event;
  try {
    event = JSON.parse(readFile(env.GITHUB_EVENT_PATH, 'utf8'));
  } catch (error) {
    throw new Error(
      `cannot read GITHUB_EVENT_PATH for CI base resolution: ${error.message}`
    );
  }
  if (!event || typeof event !== 'object' || Array.isArray(event))
    throw new Error('invalid GITHUB_EVENT_PATH payload for CI base resolution');

  const eventName = env.GITHUB_EVENT_NAME;
  const requireCommit = (candidate, label) => {
    if (!FULL_SHA.test(candidate ?? '') || ZERO_SHA.test(candidate))
      throw new Error(
        `missing or zero ${label} for CI base resolution; no HEAD^1 fallback`
      );
    return git(['rev-parse', '--verify', `${candidate}^{commit}`]);
  };
  const defaultBranchName = () => {
    const raw = event.repository?.default_branch;
    const branch = typeof raw === 'string' && raw.trim() ? raw.trim() : 'main';
    if (!/^[^\s-][^\s]*$/u.test(branch) || branch.includes('..'))
      throw new Error(`invalid default branch ${String(raw)}`);
    return branch;
  };
  const defaultBranchMergeBase = () => {
    const remoteRef = `origin/${defaultBranchName()}`;
    const remoteCommit = git([
      'rev-parse',
      '--verify',
      `${remoteRef}^{commit}`,
    ]).trim();
    const base = git(['merge-base', 'HEAD', remoteCommit]).trim();
    const baseCommit = requireCommit(base, `${remoteRef} merge-base`).trim();
    git(['merge-base', '--is-ancestor', baseCommit, remoteCommit]);
    return baseCommit;
  };

  if (
    eventName === 'pull_request' ||
    eventName === 'pull_request_target' ||
    (!eventName && event.pull_request)
  )
    return requireCommit(
      event.pull_request?.base?.sha,
      `${eventName || 'pull_request'}.base.sha`
    );

  if (eventName === 'merge_group' || (!eventName && event.merge_group))
    return requireCommit(event.merge_group?.base_sha, 'merge_group.base_sha');

  if (eventName === 'push' || (!eventName && 'before' in event)) {
    const ref = event.ref ?? env.GITHUB_REF;
    if (!ref || ref === `refs/heads/${defaultBranchName()}`)
      return requireCommit(event.before, 'push.before');
    return defaultBranchMergeBase();
  }

  if (eventName === 'workflow_dispatch') return defaultBranchMergeBase();

  throw new Error(
    `unsupported CI event ${eventName || '(unknown)'} for base resolution; no HEAD^1 fallback`
  );
}

/**
 * Reads a landed commit's ADMISSION_SOURCE patch from `repoRoot`.
 * Fails closed unless `baseRef` (the pre-change base revision) resolves to a
 * commit in a non-shallow repository and `sha` is an ancestor of `baseRef`, so
 * unmerged commits and commits introduced by the change itself are refused.
 */
function gitCommitPatch(repoRoot, baseRef) {
  return (sha) => {
    if (typeof baseRef !== 'string' || !/^[^\s-][^\s]*$/u.test(baseRef.trim()))
      throw new Error('missing base revision for admission commit check');
    if (typeof sha !== 'string' || !FULL_SHA.test(sha))
      throw new Error(`invalid admission commit ${String(sha)}`);
    const git = (args) =>
      execFileSync('git', args, {
        cwd: repoRoot,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      });
    if (git(['rev-parse', '--is-shallow-repository']).trim() === 'true')
      throw new Error('shallow repository cannot verify admission ancestry');
    const base = git([
      'rev-parse',
      '--verify',
      `${baseRef.trim()}^{commit}`,
    ]).trim();
    const commit = git(['rev-parse', '--verify', `${sha}^{commit}`]).trim();
    git(['merge-base', '--is-ancestor', commit, base]);
    return git(['show', '--format=', commit, '--', ADMISSION_SOURCE]);
  };
}

module.exports = {
  ADMISSION_SOURCE,
  COMMIT_ONLY_MOUNT_APPS,
  UNSAFE_GATEWAY_CONFIG,
  GATEWAY_MOUNT_ADMISSION_RULES,
  GATEWAY_MOUNT_APPS,
  addedGatewayMounts,
  addedGatewayServiceBindings,
  admissionCommitProblems,
  commitOnlyMountProblems,
  datedMountRefProblems,
  gatewayAdmissionProblems,
  gatewayConfigAdditions,
  gatewayMountBindings,
  hasUnsafeConfigKey,
  gatewayMountDecisionApp,
  gitCommitPatch,
  resolveGuardBase,
  serviceBindingAdmissionProblems,
};
