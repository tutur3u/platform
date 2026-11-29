import { spawnSync } from 'node:child_process';
import { assertRepo } from './ci-github';
import { githubHost } from './ci-github-cache';

export class GhReadUsage extends Error {}

const apiValued = {
  '-X': 'method',
  '-H': 'header',
  '-f': 'raw-field',
  '-F': 'field',
  '-q': 'jq',
  '-t': 'template',
  '-p': 'preview',
  ...Object.fromEntries(
    [
      'method',
      'header',
      'raw-field',
      'field',
      'jq',
      'template',
      'preview',
      'hostname',
      'input',
      'cache',
    ].map((flag) => [`--${flag}`, flag])
  ),
};
export const commonHelp = { '--help': 'help', '-h': 'help' };

const apiBoolean = {
  ...commonHelp,
  '-i': 'include',
  '--include': 'include',
  '--paginate': 'paginate',
  '--slurp': 'slurp',
  '--silent': 'silent',
  '--verbose': 'verbose',
  '--allow-escape-sequences': 'allow-escape-sequences',
};

export function parseGhFlags(
  args: string[],
  valued: Record<string, string>,
  boolean: Record<string, string>
) {
  const values = new Map<string, string[]>();
  const switches = new Set<string>();
  const positionals: string[] = [];
  let invalid = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === '--') {
      positionals.push(...args.slice(i + 1));
      break;
    }
    if (!arg.startsWith('-') || arg === '-') {
      positionals.push(arg);
      continue;
    }
    const long = arg.startsWith('--');
    let pending = long ? arg : arg.slice(1);
    while (pending) {
      const flag = long ? pending.split('=', 1)[0]! : `-${pending[0]}`;
      const tail = pending.slice(long ? flag.length : 1);
      const option = Object.hasOwn(valued, flag) ? valued[flag] : undefined;
      if (option) {
        const value = tail.startsWith('=') ? tail.slice(1) : tail || args[++i];
        if (value === undefined) invalid = true;
        else values.set(option, [...(values.get(option) ?? []), value]);
        break;
      }
      if (!Object.hasOwn(boolean, flag)) {
        invalid = true;
        break;
      }
      const enabled = tail.startsWith('=') ? tail.slice(1) : 'true';
      if (enabled === 'true') switches.add(boolean[flag]!);
      else if (enabled === 'false') switches.delete(boolean[flag]!);
      else invalid = true;
      pending = long || tail.startsWith('=') ? '' : tail;
    }
  }
  return {
    values,
    switches,
    positionals,
    invalid,
    one: (key: string) => values.get(key)?.at(-1),
  };
}

export function parseGhApi(args: string[]) {
  const parsed = parseGhFlags(args, apiValued, apiBoolean);
  const fields = ['raw-field', 'field', 'input'].some((key) =>
    parsed.values.has(key)
  );
  const method = parsed.one('method') ?? (fields ? 'POST' : 'GET');
  return { ...parsed, method: method.toUpperCase() };
}

function localGit(args: string[], env: NodeJS.ProcessEnv) {
  const result = spawnSync('git', args, {
    env,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    timeout: 5_000,
  });
  return result.status === 0 ? result.stdout.trim() : '';
}

function readRepo(repo: string | undefined) {
  try {
    return assertRepo(repo).toLowerCase();
  } catch {
    throw new GhReadUsage('Expected a repository in OWNER/REPO form.');
  }
}

export function ghRepo(explicit: string | undefined, env: NodeJS.ProcessEnv) {
  const chosen = explicit ?? env.GH_REPO;
  if (chosen) {
    const parts = chosen.split('/');
    const host = parts.length === 3 ? parts.shift() : undefined;
    return {
      repo: readRepo(parts.join('/')),
      host: githubHost(host ?? env.GH_HOST ?? 'github.com'),
    };
  }
  const remote =
    localGit(['config', '--get', 'checkout.defaultRemote'], env) || 'origin';
  const url = localGit(['remote', 'get-url', remote], env);
  const match =
    /^(?:(?:https?|ssh):\/\/(?:[^/@]+@)?([^/:]+)(?::\d+)?\/|(?:[^/@]+@)?([^/:]+):)([^/]+\/[^/]+)\/?$/u.exec(
      url
    );
  if (!match)
    throw new GhReadUsage('Specify a repository with --repo or GH_REPO.');
  return {
    repo: readRepo(match[3]?.replace(/\.git$/u, '')),
    host: githubHost(match[1] ?? match[2]!),
  };
}

export function apiPlaceholders(endpoint: string, env: NodeJS.ProcessEnv) {
  if (!/\{(?:owner|repo|branch)\}/u.test(endpoint)) return endpoint;
  const [owner, repo] = ghRepo(undefined, env).repo.split('/');
  return endpoint.replace(/\{(owner|repo|branch)\}/gu, (_, name: string) => {
    if (name === 'owner') return owner!;
    if (name === 'repo') return repo!;
    const branch = localGit(['symbolic-ref', '--short', 'HEAD'], env);
    if (!branch)
      throw new GhReadUsage('Cannot resolve {branch} in a detached checkout.');
    return encodeURIComponent(branch);
  });
}
