// Gateway mounts that the dated standing rule never admits. Each one needs
// its own landed admission commit, cited by full URL on the gateway config's
// usage-allowlist entry in the change that adds its MOUNT_<APP> binding. A
// pull request, a dated standing-rule ref, a short SHA or a placeholder fails.
const COMMIT_ONLY_MOUNT_APPS = Object.freeze(['external', 'playground']);
const LANDED_COMMIT_URL =
  /^https:\/\/github\.com\/tutur3u\/platform\/commit\/[0-9a-f]{40}$/;

/** App names of the `MOUNT_<APP>` service bindings in a gateway config. */
function gatewayMountBindings(source) {
  return new Set(
    [
      ...String(source ?? '').matchAll(
        /"binding"\s*:\s*"MOUNT_([A-Z][A-Z0-9_]*)"/g
      ),
    ].map(([, name]) => name.toLowerCase().replaceAll('_', '-'))
  );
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
