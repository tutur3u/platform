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

// The deploy CLI's JSONC parser assigns each member with `object[key] = value`,
// so a `__proto__` member becomes the object's prototype and the CLI reads
// any `services` list under it as live bindings, while JSON.parse keeps it as
// an ordinary property. A config with such a key at any depth is refused rather
// than read, and so are `constructor` and `prototype`.
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
/** Added-mount entry for a gateway config that carries an unsafe key. */
const UNSAFE_GATEWAY_CONFIG = Symbol('unsafe gateway config key');

const MOUNT_BINDING = /^MOUNT_([A-Z][A-Z0-9_]*)$/;
const mountApp = (name) => name.toLowerCase().replaceAll('_', '-');

/** Comment-free config text, parsed when it is JSON, with its unsafe-key flag. */
function readGatewayConfig(source) {
  const text = stripJsonc(String(source ?? ''));
  let unsafe = false;
  try {
    const config = JSON.parse(text || '{}', (key, value) => {
      if (UNSAFE_KEYS.has(key)) unsafe = true;
      return value;
    });
    return { text, config, unsafe };
  } catch {
    // Unparsed text: decode every member name; one that will not decode
    // counts as unsafe.
    for (const [, name] of text.matchAll(/"((?:[^"\\]|\\.)*)"\s*:/g)) {
      try {
        unsafe ||= UNSAFE_KEYS.has(JSON.parse(`"${name}"`));
      } catch {
        unsafe = true;
      }
    }
    return { text, config: undefined, unsafe };
  }
}

/** Whether a gateway config has a `__proto__`, `constructor` or `prototype` key. */
function hasUnsafeConfigKey(source) {
  return readGatewayConfig(source).unsafe;
}

/**
 * App names of the `MOUNT_<APP>` service bindings in a gateway config: the
 * top-level and per-environment `services` lists, read after comments are
 * removed. A config that does not parse is scanned (still without comments)
 * so no live binding can be missed.
 */
function gatewayMountBindings(source) {
  const { text, config } = readGatewayConfig(source);
  if (config === undefined)
    return new Set(
      [...text.matchAll(/"binding"\s*:\s*"MOUNT_([A-Z][A-Z0-9_]*)"/g)].map(
        ([, name]) => mountApp(name)
      )
    );
  const lists = [
    config?.services,
    ...Object.values(config?.env ?? {}).map((env) => env?.services),
  ];
  const apps = new Set();
  for (const list of lists)
    for (const service of Array.isArray(list) ? list : []) {
      const match = MOUNT_BINDING.exec(service?.binding ?? '');
      if (match) apps.add(mountApp(match[1]));
    }
  return apps;
}

/**
 * Apps whose `MOUNT_<APP>` gateway binding is in `current` but not `base`,
 * plus UNSAFE_GATEWAY_CONFIG when `current` has an unsafe key. The marker
 * never throws, so the caller cannot mistake it for a missing base.
 */
function addedGatewayMounts(base, current) {
  const before = gatewayMountBindings(base);
  const added = [...gatewayMountBindings(current)].filter(
    (app) => !before.has(app)
  );
  return hasUnsafeConfigKey(current)
    ? [...added, UNSAFE_GATEWAY_CONFIG]
    : added;
}

/**
 * Problems for commit-only mounts the change adds without a landed commit
 * URL, and for a gateway config with an unsafe key, whatever its decision.
 */
function commitOnlyMountProblems(configPath, allowlist, mountsAdded = []) {
  const decision = allowlist.files?.[configPath]?.admitted?.decision;
  const unsafe = mountsAdded.includes(UNSAFE_GATEWAY_CONFIG)
    ? [
        `${configPath}: __proto__, constructor and prototype keys are refused; the deploy CLI reads bindings through them`,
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
