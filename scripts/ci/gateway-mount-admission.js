const { execFileSync } = require('node:child_process');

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
const GATEWAY_MOUNT_ADMISSION_RULES = Object.freeze({
  'IRIS-GATEWAY-MOUNT-ADMISSION-20261128': GATEWAY_MOUNT_APPS,
  'IRIS-GATEWAY-MOUNT-ADMISSION-20261206': Object.freeze(['research']),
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

/**
 * One reading of a gateway config: the app names of its `MOUNT_<APP>` service
 * bindings (the top-level and per-environment `services` lists) and whether
 * the config must be refused. Comments are removed first. A config that does
 * not parse is refused, and its bindings are still scanned from the
 * comment-free text so a report can name them.
 */
function readGatewayConfig(source) {
  const text = stripJsonc(String(source ?? '').replace(/^\uFEFF/, ''));
  const mounts = new Set();
  let config;
  let unsafe = false;
  try {
    config = JSON.parse(text || '{}', (key, value) => {
      if (UNSAFE_KEYS.has(key)) unsafe = true;
      return value;
    });
  } catch {
    for (const [, name] of text.matchAll(
      /"binding"\s*:\s*"MOUNT_([A-Z][A-Z0-9_]*)"/g
    ))
      mounts.add(mountApp(name));
    return { mounts, unsafe: true };
  }
  const lists = [
    config?.services,
    ...Object.values(config?.env ?? {}).map((env) => env?.services),
  ];
  for (const list of lists)
    for (const service of Array.isArray(list) ? list : []) {
      const match = MOUNT_BINDING.exec(service?.binding ?? '');
      if (match) mounts.add(mountApp(match[1]));
    }
  return { mounts, unsafe };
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
const RULE_LINE = /^\+\s*'(IRIS-GATEWAY-MOUNT-ADMISSION-\d{8})'\s*:(.*)$/u;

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

/** Reads a commit's ADMISSION_SOURCE patch from the repository at `repoRoot`. */
function gitCommitPatch(repoRoot) {
  return (sha) =>
    execFileSync('git', ['show', '--format=', sha, '--', ADMISSION_SOURCE], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
}

module.exports = {
  ADMISSION_SOURCE,
  COMMIT_ONLY_MOUNT_APPS,
  UNSAFE_GATEWAY_CONFIG,
  GATEWAY_MOUNT_ADMISSION_RULES,
  GATEWAY_MOUNT_APPS,
  addedGatewayMounts,
  admissionCommitProblems,
  commitOnlyMountProblems,
  datedMountRefProblems,
  gatewayMountBindings,
  hasUnsafeConfigKey,
  gatewayMountDecisionApp,
  gitCommitPatch,
};
