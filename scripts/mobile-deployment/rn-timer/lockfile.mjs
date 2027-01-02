// Compares what bun.lock resolves for the app, so that an update of another
// app in the same lockfile does not stop the timer.
import { stopUnless } from './facts.mjs';

const WORKSPACE = 'apps/mobile-react-native';
const KINDS = [
  'dependencies',
  'devDependencies',
  'optionalDependencies',
  'peerDependencies',
];

/** bun.lock is JSON with a comma after the last entry. */
function parse(text) {
  return JSON.parse(
    text.replace(/"(?:[^"\\]|\\.)*"|,(?=\s*[}\]])/gu, (part) =>
      part === ',' ? '' : part
    )
  );
}

/** `a/@b/c` as its package names: a, @b/c. */
function chain(key) {
  return key.match(/(?:@[^/]+\/)?[^/]+/gu) ?? [];
}

/** The nearest entry for a name, from the innermost folder outwards. */
function resolve(packages, from, name) {
  for (let depth = from.length; depth >= 0; depth--) {
    const key = [...from.slice(0, depth), name].join('/');
    if (Object.hasOwn(packages, key)) return key;
  }
  return null;
}

/** Everything in the lockfile that decides the packages of the app. */
export function appPackages(text) {
  const { packages, workspaces, ...rest } = parse(text);
  const app = workspaces?.[WORKSPACE];
  stopUnless(
    app?.name && packages && typeof packages === 'object',
    'bun.lock does not describe the app.'
  );
  const found = new Map();
  const queue = [{ from: [app.name], entry: app }];
  while (queue.length) {
    const { from, entry } = queue.pop();
    const optional = new Set([
      ...Object.keys(entry.optionalDependencies ?? {}),
      ...Object.keys(entry.peerDependencies ?? {}),
    ]);
    for (const kind of KINDS)
      for (const name of Object.keys(entry[kind] ?? {})) {
        const key = resolve(packages, from, name);
        if (!key) {
          stopUnless(optional.has(name), `bun.lock does not resolve ${name}.`);
          continue;
        }
        if (found.has(key)) continue;
        const value = packages[key];
        stopUnless(Array.isArray(value), `bun.lock holds no ${name}.`);
        found.set(key, value);
        const shared = /@workspace:(.+)$/u.exec(value[0])?.[1];
        const next = shared
          ? workspaces[shared]
          : value.find((part) => part && typeof part === 'object');
        queue.push({ from: chain(key), entry: next ?? {} });
      }
  }
  return JSON.stringify([
    rest,
    app,
    [...found].sort(([a], [b]) => (a < b ? -1 : 1)),
  ]);
}

export function sameAppPackages(before, after) {
  return before === after || appPackages(before) === appPackages(after);
}
