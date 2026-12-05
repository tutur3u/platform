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

const MOUNT_BINDING = /^MOUNT_([A-Z][A-Z0-9_]*)$/;
const mountApp = (name) => name.toLowerCase().replaceAll('_', '-');

/**
 * App names of the `MOUNT_<APP>` service bindings in a gateway config: the
 * top-level and per-environment `services` lists, read after comments are
 * removed. A config that does not parse is scanned (still without comments)
 * so no live binding can be missed.
 */
function gatewayMountBindings(source) {
  const text = stripJsonc(String(source ?? ''));
  let config;
  try {
    config = JSON.parse(text || '{}');
  } catch {
    return new Set(
      [...text.matchAll(/"binding"\s*:\s*"MOUNT_([A-Z][A-Z0-9_]*)"/g)].map(
        ([, name]) => mountApp(name)
      )
    );
  }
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

/** Apps whose `MOUNT_<APP>` gateway binding is in `current` but not `base`. */
function addedGatewayMounts(base, current) {
  const before = gatewayMountBindings(base);
  return [...gatewayMountBindings(current)].filter((app) => !before.has(app));
}

/** Problems for commit-only mounts the change adds without a landed commit URL. */
function commitOnlyMountProblems(configPath, allowlist, mountsAdded = []) {
  const decision = allowlist.files?.[configPath]?.admitted?.decision;
  return mountsAdded
    .filter((app) => COMMIT_ONLY_MOUNT_APPS.includes(app))
    .filter((app) => !LANDED_COMMIT_URL.test(decision ?? ''))
    .map(
      (app) =>
        `${configPath}: the /${app} mount needs its landed admission commit URL`
    );
}

module.exports = {
  COMMIT_ONLY_MOUNT_APPS,
  addedGatewayMounts,
  commitOnlyMountProblems,
  gatewayMountBindings,
};
