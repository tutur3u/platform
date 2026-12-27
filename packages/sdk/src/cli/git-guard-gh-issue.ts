import { parseGhApi } from './gh-read-args';
import {
  gitGuardHome,
  isGuardedRepo,
  readGitGuardConfig,
  repoSlugFromRemote,
} from './git-guard-config';
import { cwdRemoteSlugs, positionalsOf, readInputFile } from './git-guard-gh';
import { githubApiPath } from './git-guard-gh-path';
import { appendGuardLog, consumeOverride } from './git-guard-log';

// New work on a guarded repository goes to the Tuturuuu task board, not to
// GitHub issues. Reading, commenting on, editing and closing issues stay open.

export type IssueVia = 'issue create' | 'api rest' | 'api graphql';
export interface IssueClassification {
  via: IssueVia;
  /** From -R/--repo or the REST path; undefined when the call names none. */
  repo?: string;
  /** The call names a repository only by an id, which cannot be checked. */
  byId?: boolean;
}

// `gh issue create` flags that take the next argument as their value.
const issueValued =
  /^(?:-[RtbFalmpT]|--(?:repo|title|body|body-file|assignee|label|milestone|project|template|recover))$/u;
/** True for a real help flag, not for a title or body that says `--help`. */
const asksForHelp = (argv: string[]) =>
  argv.some(
    (arg, i) =>
      (arg === '--help' || arg === '-h') &&
      !argv.slice(0, i).includes('--') &&
      !issueValued.test(argv[i - 1] ?? '')
  );

function repoFlag(argv: string[]) {
  let value: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--') break;
    if (arg === '-R' || arg === '--repo') value = argv[++i];
    else if (arg.startsWith('--repo=')) value = arg.slice('--repo='.length);
    else if (/^-R./u.test(arg)) value = arg.slice(2).replace(/^=/u, '');
  }
  return value;
}

const apiArgs = (argv: string[]) =>
  parseGhApi(argv.slice(argv.indexOf('api') + 1));

function graphqlCall(argv: string[]) {
  if (positionalsOf(argv)[0] !== 'api') return undefined;
  const api = apiArgs(argv);
  const endpoint = api.positionals[0];
  if (!endpoint || githubApiPath(endpoint)?.toLowerCase() !== 'graphql')
    return undefined;
  const files = [
    api.one('input'),
    ...(api.values.get('field') ?? []).map(
      (field) => /^[^=]*=@(.*)$/su.exec(field)?.[1]
    ),
  ].filter((file) => file !== undefined);
  return { files };
}

export const readsGraphqlFromStdin = (argv: string[]) =>
  graphqlCall(argv)?.files.includes('-') ?? false;

/** Undefined when the gh call cannot open an issue. */
export function classifyGhIssue(
  argv: string[],
  stdin = ''
): IssueClassification | undefined {
  const [command, sub] = positionalsOf(argv);
  if (command === 'issue' && (sub === 'create' || sub === 'new'))
    return asksForHelp(argv)
      ? undefined
      : { via: 'issue create', repo: repoFlag(argv) };
  if (command !== 'api' || apiArgs(argv).switches.has('help'))
    return undefined;
  const graphql = graphqlCall(argv);
  if (graphql) {
    const text = [argv.join(' '), stdin, ...graphql.files.map(readInputFile)];
    return /\bcreateIssue\b/iu.test(text.join(' '))
      ? { via: 'api graphql', byId: true }
      : undefined;
  }
  const api = apiArgs(argv);
  if (api.method !== 'POST' || !api.positionals[0]) return undefined;
  const path = githubApiPath(api.positionals[0]);
  if (!path) return undefined;
  if (/^repositories\/[^/]+\/issues$/iu.test(path))
    return { via: 'api rest', byId: true };
  const match = /^repos\/([^/]+)\/([^/]+)\/issues$/iu.exec(path);
  if (!match) return undefined;
  const named = !/^[{:]/u.test(match[1]!) && !/^[{:]/u.test(match[2]!);
  return {
    via: 'api rest',
    ...(named ? { repo: `${match[1]}/${match[2]}` } : {}),
  };
}

/** Returns the guarded repository that refused the call, or null. */
export async function checkGhIssue(options: {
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
  const issue = classifyGhIssue(options.argv, options.stdin);
  if (!issue) return null;
  let guarded: string[];
  if (issue.byId) {
    // An id does not say which repository it is, so any guarded one may be
    // meant. Naming the one of this checkout first makes the message useful.
    const here = (options.remotes ?? cwdRemoteSlugs(cwd)).filter((slug) =>
      isGuardedRepo(config, slug)
    );
    guarded = [...new Set([...here, ...config.repos])];
  } else {
    const explicit = repoSlugFromRemote(issue.repo ?? env.GH_REPO);
    const candidates = explicit
      ? [explicit]
      : (options.remotes ?? cwdRemoteSlugs(cwd));
    guarded = candidates.filter((slug) => isGuardedRepo(config, slug));
  }
  if (!guarded.length) return null;
  for (const repo of guarded) {
    const override = await consumeOverride(
      { kind: 'issue', repo, ref: '*' },
      { machine: config.machine, cwd },
      home
    );
    if (!override) continue;
    stderr(
      `ttr git guard: issue creation on ${repo} allowed once by override ${override.id} (approved by ${override.approvedBy}: ${override.reason}).\n`
    );
    return null;
  }
  const repo = guarded[0]!;
  await appendGuardLog(
    {
      event: 'refused',
      kind: 'issue',
      machine: config.machine,
      repo,
      ref: '*',
      code: issue.via,
      cwd,
    },
    home
  );
  stderr(
    [
      `ttr git guard: a new GitHub issue (${issue.via}) on ${repo} refused on ${config.machine}.`,
      ...(issue.byId
        ? [
            'This call names the repository by an id, so it cannot be checked. For another',
            'repository use: gh issue create -R <owner/repo>',
          ]
        : []),
      'Put the work on the task board instead: `ttr tasks create`, workspace Tuturuuu,',
      'board "Platform backlog (from GitHub)" (key GH).',
      'A real exception needs an explicit, logged, single-use override:',
      `  ttr git guard allow-once --kind issue --repo ${repo} --reason "<why>" --approved-by <who>`,
      '',
    ].join('\n')
  );
  return repo;
}
