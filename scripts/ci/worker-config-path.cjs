// Match legacy config filenames for static policy inspection.
const LEGACY_CONFIG_PREFIX = 'wran' + 'gler';
const WORKER_CONFIG_PATH = new RegExp(
  String.raw`(?:^|/)(?:${LEGACY_CONFIG_PREFIX}[^/]*\.(?:jsonc|json|toml)|void[^/]*\.config\.ts|cloudflare\.config\.ts)$`
);

module.exports = { LEGACY_CONFIG_PREFIX, WORKER_CONFIG_PATH };
