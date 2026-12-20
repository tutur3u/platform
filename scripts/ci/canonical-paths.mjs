import * as registry from '../../packages/utils/src/app-mounts.ts';

export function normalize(value) {
  let decoded = value;
  // Decode paths before splitting so escaped separators are boundaries too.
  try {
    decoded = decodeURIComponent(value);
  } catch {
    decoded = value.replace(/%([a-f0-9]{2})/gi, (_, byte) =>
      String.fromCharCode(Number.parseInt(byte, 16))
    );
  }
  return decoded.replaceAll('\\', '/').toLowerCase();
}

export function mountIndex(bases = registry.ONE_ORIGIN_APP_BASE_PATHS) {
  const index = new Map();
  for (const [app, base] of Object.entries(bases)) {
    for (const path of [
      base,
      ...(registry.ONE_ORIGIN_APP_ALIAS_BASE_PATHS[app] ?? []),
    ]) {
      index.set(normalize(path).split('/').filter(Boolean).join('/'), app);
    }
  }
  return index;
}

const mounts = mountIndex();
export function mountedOwner(parts) {
  return mounts.get(parts.slice(0, 2).join('/')) ?? mounts.get(parts[0]);
}

export function workspaceOwner(parts) {
  const [section, child] = parts;
  if (section === 'boards') return 'tasks';
  if (section === 'documents') return 'docs-app';
  if (section === 'office') return mounts.get(child);
  return mountedOwner(parts);
}

const hosts = new Map([...mounts].filter(([base]) => !base.includes('/')));
for (const app of Object.keys(registry.ONE_ORIGIN_APP_BASE_PATHS))
  hosts.set(app, app);
hosts.set('infrastructure', 'infra');

export function legacy(value, active) {
  const input = normalize(value.replace(/^\$\//, '/'));
  if (!input.startsWith('/') && !/^https?:/.test(input)) return false;
  let url;
  try {
    url = new URL(input, registry.SHARED_APP_ORIGIN);
  } catch {
    return false;
  }
  const domain = new URL(registry.SHARED_APP_ORIGIN).hostname;
  if (url.hostname.endsWith('.' + domain)) {
    return active.has(hosts.get(url.hostname.slice(0, -domain.length - 1)));
  }
  if (url.hostname !== domain) return false;
  const parts = url.pathname.split('/').filter(Boolean);
  const localized = ['en', 'vi'].includes(parts[0]);
  if (localized) parts.shift();
  if (!parts.length || parts[0] === 'api') return false;
  const mounted = mountedOwner(parts);
  if (mounted && active.has(mounted)) {
    return (
      localized || url.pathname.includes('//') || url.pathname.endsWith('/')
    );
  }
  return active.has(workspaceOwner(parts.slice(1)));
}
