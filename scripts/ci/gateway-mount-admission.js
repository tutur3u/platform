// Gateway mounts that the dated standing rule never admits. Each one needs
// its own landed admission commit, cited by full URL on the gateway config's
// usage-allowlist entry in the change that adds its MOUNT_<APP> binding. A
// pull request, a dated standing-rule ref, a short SHA or a placeholder fails.
const COMMIT_ONLY_MOUNT_APPS = Object.freeze(['external', 'playground']);
const LANDED_COMMIT_URL =
  /^https:\/\/github\.com\/tutur3u\/platform\/commit\/[0-9a-f]{40}$/;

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

module.exports = {
  COMMIT_ONLY_MOUNT_APPS,
  UNSAFE_GATEWAY_CONFIG,
  addedGatewayMounts,
  commitOnlyMountProblems,
  gatewayMountBindings,
  hasUnsafeConfigKey,
};
