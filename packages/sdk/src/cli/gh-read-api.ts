import type { CiCache } from './ci-cache';
import {
  cachedGithubGet,
  downloadKind,
  RUNS_ACTIVE_TTL_MS,
  RUNS_DONE_TTL_MS,
  runsTtl,
} from './ci-github';
import { githubHost, githubOrigin } from './ci-github-cache';
import { apiPlaceholders, GhReadUsage, parseGhApi } from './gh-read-args';
import { graphqlProjection } from './gh-read-graphql';

const PAGE_LIMIT = 30;
const PR_TTL_MS = 120_000;
const COMMIT_CHECKS_DONE_TTL_MS = 300_000;

const readFamily =
  /^\/?repos\/[^/?#]+\/[^/?#]+\/(?:actions(?:\/|$)|commits\/.+\/(?:check-runs|status(?:es)?)\/?$|pulls(?:\/|$))/iu;
const orgFamily = /^\/?orgs\/[^/?#]+\/actions\/runners(?:[/_-]|$)/iu;
const isCachedFamily = (path: string) =>
  readFamily.test(path) || orgFamily.test(path);
const orgPath = /^\/orgs\/[a-z\d_.-]+\//iu;
const repoPath = /^\/repos\/([a-z\d_.-]+)\/([a-z\d_.-]+)\//iu;

export function resourceTtl(path: string) {
  return (body: unknown) => {
    if (
      /\/actions\/(?:workflows\/[^/]+\/)?runs(?:\/?$|\/\d+(?:\/attempts\/\d+)?\/?$)/u.test(
        path
      )
    )
      return runsTtl(body);
    if (/\/check-runs\/?$/u.test(path)) {
      const checks =
        (body as { check_runs?: { status: string }[] } | undefined)
          ?.check_runs ?? [];
      return /\/commits\/[a-f\d]{40}\//iu.test(path) &&
        checks.length > 0 &&
        checks.every((run) => run.status === 'completed')
        ? COMMIT_CHECKS_DONE_TTL_MS
        : RUNS_ACTIVE_TTL_MS;
    }
    if (/\/actions\/runs\/\d+(?:\/attempts\/\d+)?\/jobs\/?$/u.test(path)) {
      const jobs =
        (body as { jobs?: { status: string }[] } | undefined)?.jobs ?? [];
      return jobs.length && jobs.every((job) => job.status === 'completed')
        ? RUNS_DONE_TTL_MS
        : RUNS_ACTIVE_TTL_MS;
    }
    if (/\/status(?:es)?\/?$/u.test(path)) return RUNS_ACTIVE_TTL_MS;
    if (/\/pulls(?:\/|$)/u.test(path)) return PR_TTL_MS;
    return RUNS_DONE_TTL_MS;
  };
}

export function planApiRead(args: string[], env: NodeJS.ProcessEnv) {
  const api = parseGhApi(args);
  const endpoint = api.positionals[0];
  if (
    api.switches.has('help') ||
    api.method !== 'GET' ||
    !endpoint ||
    !isCachedFamily(endpoint.split('?')[0]!)
  )
    return undefined;
  const allowed = new Set([
    'method',
    'hostname',
    'jq',
    'raw-field',
    'field',
    'cache',
  ]);
  if (
    api.invalid ||
    api.positionals.length !== 1 ||
    [...api.values.keys()].some((flag) => !allowed.has(flag)) ||
    api.switches.has('include') ||
    api.switches.has('verbose') ||
    (api.switches.has('slurp') && !api.switches.has('paginate'))
  ) {
    throw new GhReadUsage(
      'This cached GitHub GET supports --hostname, --jq, --paginate, --slurp, --silent, and explicit GET query fields. Custom headers, request bodies, and templates are unsupported.'
    );
  }
  const host = githubHost(
    api.one('hostname') ??
      env.GH_HOST ??
      (env.GH_REPO?.split('/').length === 3
        ? env.GH_REPO.split('/')[0]!
        : 'github.com')
  );
  const origin = githubOrigin(host);
  const path = apiPlaceholders(endpoint, env).replace(/^\/?/u, '/');
  const [rawPath] = path.split('?');
  if (
    (!repoPath.test(rawPath!) && !orgPath.test(rawPath!)) ||
    !isCachedFamily(rawPath!) ||
    /[#\\\r\n]/u.test(path) ||
    rawPath!.split('/').some((segment) => /^(?:\.|%2e){1,2}$/iu.test(segment))
  ) {
    throw new GhReadUsage(
      'Expected a repository-relative GitHub API endpoint.'
    );
  }
  const url = new URL(`${origin}${path}`);
  const prefix = new URL(origin).pathname.replace(/\/$/u, '');
  url.pathname =
    prefix +
    url.pathname
      .slice(prefix.length)
      .replace(repoPath, (match) => match.toLowerCase())
      .replace(orgPath, (match) => match.toLowerCase());
  for (const [flag, typed] of [
    ['raw-field', false],
    ['field', true],
  ] as const) {
    for (const field of api.values.get(flag) ?? []) {
      const split = field.indexOf('=');
      const key = field.slice(0, split);
      const value = field.slice(split + 1);
      if (
        split < 1 ||
        (typed &&
          (value.startsWith('@') || key.includes('[') || key.includes(']')))
      ) {
        throw new GhReadUsage(
          'Use scalar GET query fields. File inputs and nested typed fields are unsupported.'
        );
      }
      url.searchParams.append(key, typed ? apiPlaceholders(value, env) : value);
    }
  }
  const jq = api.one('jq');
  const paginate = api.switches.has('paginate');
  if (paginate && !url.searchParams.has('per_page'))
    url.searchParams.set('per_page', '100');
  const ttl = resourceTtl(rawPath!.toLowerCase());
  const download = downloadKind(url.pathname);
  if (download && (jq || paginate)) {
    throw new GhReadUsage(
      'GitHub log and archive downloads do not support --jq or --paginate.'
    );
  }
  const projection =
    host === 'github.com' &&
    !url.search &&
    !paginate &&
    !api.switches.has('silent')
      ? graphqlProjection(url.pathname, jq)
      : undefined;
  return {
    host,
    download,
    allowEscapeSequences: api.switches.has('allow-escape-sequences'),
    url: url.href,
    ttl,
    jq,
    paginate,
    projection,
    slurp: api.switches.has('slurp'),
    silent: api.switches.has('silent'),
  };
}

export async function* cachedPages<T>(
  cache: CiCache,
  url: string,
  ttl: (body: unknown) => number,
  paginate: boolean
) {
  const origin = new URL(url).origin;
  const visited = new Set<string>();
  for (let page = 0; page < PAGE_LIMIT; page++) {
    if (visited.has(url))
      throw new Error('GitHub pagination returned a repeated page.');
    visited.add(url);
    const result = await cachedGithubGet<T>(cache, url, ttl);
    yield result;
    if (!paginate) return;
    const next = /<([^>]+)>;\s*rel="next"/u.exec(result.link ?? '')?.[1];
    if (!next) return;
    const target = new URL(next, url);
    if (
      target.origin !== origin ||
      target.username ||
      target.password ||
      target.hash ||
      !/^\/(?:api\/v3\/)?(?:repos|repositories|orgs)\//u.test(target.pathname)
    ) {
      throw new Error(
        'GitHub pagination returned an unexpected repository URL.'
      );
    }
    url = target.href;
  }
  throw new Error(
    'GitHub pagination reached the 30-page cap. Request the remaining pages explicitly.'
  );
}
