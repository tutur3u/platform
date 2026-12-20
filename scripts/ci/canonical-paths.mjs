import assert from 'node:assert/strict';
import * as registry from '../../packages/utils/src/app-mounts.ts';

export function normalize(value) {
  let decoded = value.normalize('NFKC');
  for (let pass = 0; pass < 5; pass++) {
    const previous = decoded;
    try {
      decoded = decodeURIComponent(previous);
    } catch {
      decoded = previous.replace(/%([a-f0-9]{2})/gi, (_, byte) =>
        String.fromCharCode(Number.parseInt(byte, 16))
      );
    }
    decoded = decoded.normalize('NFKC');
    if (decoded === previous) break;
  }
  assert.ok(!/%[a-f0-9]{2}/i.test(decoded), 'Excessive path encoding');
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
  // Preserve protocol-relative URLs. An opaque origin followed by slashes
  // denotes a path, even if the origin itself ended with a slash.
  const input = value
    .replace(/[\t\n\r]/g, '')
    .replace(/^[\u0000-\u0020]+|[\u0000-\u0020]+$/g, '')
    .replaceAll('\\', '/')
    .replace(/^\$+\/+/, '/')
    .replace(/([^/])\$+(?=\/|$|[?#])/g, '$1');
  if (!input.startsWith('/') && !/^https?:/i.test(input)) return false;
  let url;
  try {
    url = new URL(input, registry.SHARED_APP_ORIGIN);
  } catch {
    return false;
  }
  const domain = new URL(registry.SHARED_APP_ORIGIN).hostname;
  const hostname = url.hostname
    .replace(/[\u3002\uff0e]/g, '.')
    .replace(/\.+$/, '')
    .replace(/^www\./, '');
  if (hostname.endsWith('.' + domain)) {
    return active.has(hosts.get(hostname.slice(0, -domain.length - 1)));
  }
  if (hostname !== domain) return false;
  // Decode only after parsing. Escaped query and fragment markers are path data.
  const path = url.pathname.split('/').map(normalize).join('/');
  const parts = path.split('/').filter(Boolean);
  const localized = ['en', 'vi'].includes(parts[0]);
  if (localized) parts.shift();
  if (!parts.length || parts[0] === 'api') return false;
  const mounted = mountedOwner(parts);
  if (mounted && active.has(mounted)) {
    return (
      localized ||
      ['en', 'vi'].includes(parts[mounts.has(parts[0]) ? 1 : 2]) ||
      path.includes('//') ||
      path.endsWith('/')
    );
  }
  return active.has(workspaceOwner(parts.slice(1)));
}
