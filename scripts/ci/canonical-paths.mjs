import * as registry from '../../packages/utils/src/app-mounts.ts';

// Work on pathname data only. A newly decoded slash can expose traversal
// segments which the URL parser could not see. Never walk above the root.
function collapse(path) {
  const parts = [];
  const absolute = path.startsWith('/');
  const segments = path.split('/');
  for (const segment of segments.slice(absolute ? 1 : 0)) {
    if (segment === '..') {
      // Match proxies that merge slash runs before parent traversal.
      // Keep other empty segments so duplicate mount separators still fail.
      while (parts.at(-1) === '') parts.pop();
      parts.pop();
    } else if (segment !== '.') parts.push(segment);
  }
  if (['.', '..'].includes(segments.at(-1))) parts.push('');
  return (absolute ? '/' : '') + parts.join('/');
}

function decodeSegment(segment) {
  for (let pass = 0; pass < 5; pass++) {
    const before = segment;
    try {
      // A literal percent exposed by a previous pass is data. Decode each
      // remaining byte run independently so it cannot mask a later separator.
      segment =
        pass === 0
          ? decodeURIComponent(segment)
          : segment.replace(/(?:%[a-f0-9]{2})+/gi, (bytes) => {
              try {
                return decodeURIComponent(bytes);
              } catch {
                return bytes.replace(/%[0-7][a-f0-9]/gi, (value) =>
                  decodeURIComponent(value)
                );
              }
            });
    } catch {
      return null;
    }
    segment = segment.normalize('NFKC').replaceAll('\\', '/');
    if (!/%[a-f0-9]{2}/i.test(segment)) return segment;
    if (pass > 0 && segment === before) return segment;
  }
  return null;
}

export function normalize(value) {
  const parts = value.split('/').map(decodeSegment);
  if (parts.includes(null)) return null;
  return collapse(parts.join('/')).toLowerCase();
}

export function mountIndex(bases = registry.ONE_ORIGIN_APP_BASE_PATHS) {
  const index = new Map();
  for (const [app, base] of Object.entries(bases)) {
    for (const path of [
      base,
      ...(registry.ONE_ORIGIN_APP_ALIAS_BASE_PATHS[app] ?? []),
    ]) {
      const normalized = normalize(path);
      if (normalized === null)
        throw new Error('Invalid registry mount ' + path);
      index.set(normalized.split('/').filter(Boolean).join('/'), app);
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

export function browserInput(value) {
  return value
    .replace(/[\t\n\r]/g, '')
    .replace(/^[\u0000-\u0020]+|[\u0000-\u0020]+$/g, '')
    .replaceAll('\\', '/');
}

export function legacy(value, active) {
  const input = browserInput(value);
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
  const path = normalize(url.pathname);
  if (path === null) return true;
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
