import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import {
  gitGuardHome,
  isGuardedRepo,
  REPOSITORY_IDS,
  readGitGuardConfig,
  repoSlugFromRemote,
  takesPullRequests,
} from './git-guard-config';
import { parseGhApi } from './gh-read-args';
import { githubApiPath } from './git-guard-gh-path';
import { appendGuardLog, consumeOverride } from './git-guard-log';
import { DIRECT_PUSH_CLOSED } from './git-guard-policy';

export interface GhClassification {
  createsPr: boolean;
  /** How the PR would be created, for the refusal message and log. */
  via?: 'pr create' | 'api rest' | 'api graphql' | 'stack submit';
  /** Explicit repo from -R/--repo or the REST path, when present. */
  explicitRepo?: string | null;
  head?: string;
}

function flagValue(argv: string[], names: string[]) {
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    for (const name of names) {
      if (arg === name) return argv[index + 1];
      if (name.startsWith('--') && arg.startsWith(`${name}=`))
        return arg.slice(name.length + 1);
    }
  }
  return undefined;
}

export const positionalsOf = (argv: string[]) => {
  // Flags that consume a value, so their values are not read as commands.
  const valued = new Set([
    '-R',
    '--repo',
    '-X',
    '--method',
    '-H',
    '--header',
    '--hostname',
    '-f',
    '-F',
    '--field',
    '--raw-field',
    '--input',
    '-q',
    '--jq',
    '-t',
    '--template',
  ]);
  const result: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    if (arg === '--') {
      result.push(...argv.slice(index + 1));
      break;
    }
    if (arg.startsWith('-')) {
      // Until the command is known, gh takes the next word as the value of any
      // flag but these, so `gh issue -b text create` creates an issue.
      const early = result.length < 2 && /^(?:-[^-]|--[^=]+)$/u.test(arg);
      if (early ? !/^(?:-h|--help|--version)$/u.test(arg) : valued.has(arg))
        index += 1;
      continue;
    }
    result.push(arg);
  }
  return result;
};

const isStdin = (path: string) =>
  /^(?:-|\/dev\/(?:stdin|fd\/0)|\/proc\/self\/fd\/0)$/u.test(path);

function readInputFile(path: string) {
  if (isStdin(path) || !existsSync(path)) return '';
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return '';
  }
}

export const apiArgs = (argv: string[]) =>
  parseGhApi(argv.slice(argv.indexOf('api') + 1));

/** Files a `gh api graphql` call reads; undefined for any other call. */
function graphqlFiles(argv: string[]) {
  if (positionalsOf(argv)[0] !== 'api') return undefined;
  const api = apiArgs(argv);
  const endpoint = api.positionals[0];
  if (!endpoint || githubApiPath(endpoint)?.toLowerCase() !== 'graphql')
    return undefined;
  return [
    api.one('input'),
    ...(api.values.get('field') ?? []).map(
      (field) => /^[^=]*=@(.*)$/su.exec(field)?.[1]
    ),
  ].filter((file) => file !== undefined);
}

export const readsGraphqlFromStdin = (argv: string[]) =>
  graphqlFiles(argv)?.some(isStdin) ?? false;

/** Everything a GraphQL call sends; undefined for any other call. */
export function graphqlText(argv: string[], stdin = '') {
  const files = graphqlFiles(argv);
  return (
    files && [argv.join(' '), stdin, ...files.map(readInputFile)].join(' ')
  );
}

/** `owner/repo` of a REST path, or null when it holds a placeholder. */
export const namedRepo = (owner: string, repo: string) =>
  /[{:]/u.test(`${owner}${repo}`) ? null : `${owner}/${repo}`.toLowerCase();

/** Classify a gh invocation without running it. */
export function classifyGh(argv: string[], stdin = ''): GhClassification {
  const positionals = positionalsOf(argv);
  const [command, sub] = positionals;
  const explicitRepo = repoSlugFromRemote(flagValue(argv, ['-R', '--repo']));
  if (command === 'pr' && (sub === 'create' || sub === 'new'))
    return {
      createsPr: true,
      via: 'pr create',
      explicitRepo,
      head: flagValue(argv, ['-H', '--head']),
    };
  if (command === 'stack' && (sub === 'submit' || sub === 'push'))
    return { createsPr: true, via: 'stack submit', explicitRepo };
  if (command !== 'api') return { createsPr: false };
  const graphql = graphqlText(argv, stdin);
  if (graphql !== undefined)
    return /createPullRequest/u.test(graphql)
      ? { createsPr: true, via: 'api graphql', explicitRepo }
      : { createsPr: false };
  const api = apiArgs(argv);
  if (api.method !== 'POST' || !api.positionals[0]) return { createsPr: false };
  const match =
    /^(?:repos\/([^/]+)\/([^/]+)|repositories\/(\d+))\/pulls$/iu.exec(
      githubApiPath(api.positionals[0]) ?? ''
    );
  if (!match) return { createsPr: false };
  const [, owner, repo, id] = match;
  return {
    createsPr: true,
    via: 'api rest',
    explicitRepo: id
      ? repoById(id)
      : (namedRepo(owner!, repo!) ?? explicitRepo),
  };
}

/** A number names its repository on its own, also when it is an unknown one. */
const repoById = (id: string) => REPOSITORY_IDS[id] ?? `repositories/${id}`;

/** The branch a `gh api` call would delete, with the repo when the path has it. */
export function classifyRefDelete(argv: string[]) {
  if (positionalsOf(argv)[0] !== 'api') return null;
  const api = apiArgs(argv);
  if (api.method !== 'DELETE' || !api.positionals[0]) return null;
  const path = githubApiPath(api.positionals[0]);
  if (typeof path !== 'string') return null;
  const match =
    /^(?:repos\/([^/]+)\/([^/]+)|repositories\/(\d+))\/git\/refs\/+heads\/+(.+)$/iu.exec(
      path
    );
  if (!match) return null;
  const [, owner, repo, id, branch] = match;
  return {
    repo: id ? repoById(id) : namedRepo(owner!, repo!),
    branch: branch!,
  };
}

/** A writing `gh api` call whose address the rules here cannot read. */
export function hasUnreadableAddress(argv: string[]) {
  if (positionalsOf(argv)[0] !== 'api') return false;
  const api = apiArgs(argv);
  const endpoint = api.positionals[0];
  return (
    !!endpoint &&
    !['GET', 'HEAD'].includes(api.method) &&
    githubApiPath(endpoint) === undefined
  );
}

export function cwdRemoteSlugs(cwd: string) {
  const output = spawnSync('git', ['remote', '-v'], {
    cwd,
    encoding: 'utf8',
  });
  if (output.status !== 0) return [];
  const slugs = new Set<string>();
  for (const line of output.stdout.split('\n')) {
    const url = line.split(/\s+/u)[1];
    const slug = repoSlugFromRemote(url);
    if (slug) slugs.add(slug);
  }
  return [...slugs];
}

/**
 * Decide whether a gh invocation may run. Returns `null` when allowed, or the
 * guarded repo that refused it. Repositories whose `main` changes through pull
 * requests allow creating them, except through GraphQL, where the target cannot
 * be told from the working directory. GraphQL mutations name a repository id, not a
 * slug, so a GraphQL PR creation without an explicit repo is checked against
 * every remote of the working directory and refused when the repo is unknown.
 */
export async function checkGhInvocation(options: {
  argv: string[];
  stdin?: string;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  home?: string;
  remotes?: string[];
  stderr?: (text: string) => void;
}) {
  const home = options.home ?? gitGuardHome();
  const cwd = options.cwd ?? process.cwd();
  const env = options.env ?? process.env;
  const stderr = options.stderr ?? ((text) => process.stderr.write(text));
  const config = await readGitGuardConfig(home);
  if (!config?.enabled) return null;
  if (hasUnreadableAddress(options.argv)) {
    await appendGuardLog(
      {
        event: 'refused',
        kind: 'push',
        machine: config.machine,
        repo: 'unknown',
        code: 'unreadable-address',
        cwd,
      },
      home
    );
    stderr(
      'ttr git guard: this gh api address cannot be read, so the call is refused; use a path such as repos/<owner>/<repo>/...\n'
    );
    return 'unknown';
  }
  const deletion = classifyRefDelete(options.argv);
  // `{branch}` is the checked-out branch, which may be one of the closed ones.
  if (
    deletion &&
    [...DIRECT_PUSH_CLOSED, '{branch}'].includes(deletion.branch)
  ) {
    const named = deletion.repo ?? repoSlugFromRemote(env.GH_REPO);
    const repo = (
      named ? [named] : (options.remotes ?? cwdRemoteSlugs(cwd))
    ).find(
      (slug) => isGuardedRepo(config, slug) && takesPullRequests(config, slug)
    );
    if (!repo) return null;
    await appendGuardLog(
      {
        event: 'refused',
        kind: 'push',
        machine: config.machine,
        repo,
        ref: deletion.branch,
        code: 'protected-delete',
        cwd,
      },
      home
    );
    stderr(
      `ttr git guard: ${deletion.branch} on ${repo} cannot be deleted, also not through gh api.\n`
    );
    return repo;
  }
  const classification = classifyGh(options.argv, options.stdin);
  if (!classification.createsPr) return null;

  const explicit =
    classification.explicitRepo ?? repoSlugFromRemote(env.GH_REPO);
  const candidates = explicit
    ? [explicit]
    : (options.remotes ?? cwdRemoteSlugs(cwd));
  const unknown =
    !candidates.length && classification.via === 'api graphql'
      ? ['unknown']
      : [];
  const guarded = [
    ...candidates.filter(
      (slug) =>
        isGuardedRepo(config, slug) &&
        (classification.via === 'api graphql' ||
          !takesPullRequests(config, slug))
    ),
    ...unknown,
  ];
  if (!guarded.length) return null;
  const repo = guarded[0]!;
  const ref = classification.head ?? '*';
  const override = await consumeOverride(
    { kind: 'pr', repo, ref },
    { machine: config.machine, cwd },
    home
  );
  if (override) {
    stderr(
      `ttr git guard: PR creation on ${repo} allowed once by override ${override.id} (approved by ${override.approvedBy}: ${override.reason}).\n`
    );
    return null;
  }
  await appendGuardLog(
    {
      event: 'refused',
      kind: 'pr',
      machine: config.machine,
      repo,
      ref,
      code: classification.via,
      cwd,
    },
    home
  );
  if (takesPullRequests(config, repo)) {
    stderr(
      `ttr git guard: a GraphQL call does not show which repository gets the pull request; run gh pr create -R ${repo} instead.\n`
    );
    return repo;
  }
  stderr(
    [
      `ttr git guard: pull request creation (${classification.via}) on ${repo} refused on ${config.machine}.`,
      'This repository takes no pull requests. Review locally and push',
      'fast-forward to main (`git push origin HEAD:main`), then `bun git-sync`.',
      'A real exception (release-please, dependabot, a USER-approved stack)',
      'needs an explicit, logged, single-use override:',
      `  ttr git guard allow-once --kind pr --repo ${repo} --reason "<why>" --approved-by <who>`,
      '',
    ].join('\n')
  );
  return repo;
}
