import {
  type GitGuardConfig,
  globMatch,
  takesPullRequests,
} from './git-guard-config';

const ZERO = /^0+$/u;

export interface PushUpdate {
  localRef: string;
  localSha: string;
  remoteRef: string;
  remoteSha: string;
}

export type PushDecisionCode =
  | 'ff-allowed'
  | 'allowlisted'
  | 'existing-allowed'
  | 'delete-allowed'
  | 'tag-allowed'
  | 'other-tag'
  | 'commit-text'
  | 'unknown-commits'
  | 'new-branch'
  | 'existing-branch'
  | 'branch-rewrite'
  | 'non-ff'
  | 'pull-request-only'
  | 'landing-required'
  | 'landing-verified'
  | 'no-direct-push'
  | 'protected-delete'
  | 'protected-create'
  | 'existing-only'
  | 'non-branch-ref';

export interface PushDecision {
  update: PushUpdate;
  ref: string;
  allowed: boolean;
  code: PushDecisionCode;
  /** Whether a logged one-shot override may allow this refusal. */
  overridable: boolean;
  /** Commit lines behind the refusal, as "<commit>: <line>". */
  details?: string[];
}

// Every tag that release tools, release-please and the documented rollback
// steps create. A new family has to be added here before its first push.
const RELEASE_TAGS = [
  /^release\/[a-z0-9][a-z0-9-]*\/[0-9a-f]{12}$/u,
  /^wave1-baseline\/[a-z0-9][a-z0-9-]*$/u,
  /^app-b\d+$/u,
  /^app-release-status(?:-[a-z0-9-]+)?$/u,
  /^(?:[a-z0-9][a-z0-9-]*-)?v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u,
  /^lumen-latest$/u,
];
export const isReleaseTag = (tag: string) =>
  RELEASE_TAGS.some((pattern) => pattern.test(tag));

export const isDeletion = (update: PushUpdate) => ZERO.test(update.localSha);

export const LANDING_REPO = 'tutur3u/platform';

/** Branches closed to ordinary direct pushes. */
export const DIRECT_PUSH_CLOSED = ['main', 'production'];

export function parsePrePushInput(input: string): PushUpdate[] {
  return input
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const fields = line.split(/\s+/u);
      // The local name is what was typed and may hold spaces ("HEAD^{/a b}").
      const [localSha = '', remoteRef = '', remoteSha = ''] = fields.slice(-3);
      const localRef = fields.slice(0, -3).join(' ');
      return { localRef, localSha, remoteRef, remoteSha };
    });
}

/**
 * Decide each ref update of a push to a guarded repository. `isAncestor`
 * must answer whether `older` is an ancestor of `newer` locally; an unknown
 * object counts as not an ancestor, so a stale clone is refused (fetch first)
 * rather than allowed to rewrite history.
 */
export function evaluatePush(
  config: GitGuardConfig,
  updates: PushUpdate[],
  isAncestor: (older: string, newer: string) => boolean,
  repo: string | null = null
): PushDecision[] {
  const pullRequests = takesPullRequests(config, repo);
  return updates.map((update) =>
    decide(config, update, isAncestor, pullRequests, repo === LANDING_REPO)
  );
}

function decide(
  config: GitGuardConfig,
  update: PushUpdate,
  isAncestor: (older: string, newer: string) => boolean,
  pullRequests: boolean,
  landingRepo: boolean
): PushDecision {
  const { remoteRef } = update;
  const result = (
    ref: string,
    code: PushDecisionCode,
    allowed: boolean,
    overridable = !allowed
  ): PushDecision => ({ update, ref, code, allowed, overridable });

  if (remoteRef.startsWith('refs/tags/')) {
    const tag = remoteRef.slice(10);
    return pullRequests && !isDeletion(update) && !isReleaseTag(tag)
      ? result(tag, 'other-tag', false)
      : result(tag, 'tag-allowed', true);
  }
  if (!remoteRef.startsWith('refs/heads/'))
    return result(remoteRef, 'non-branch-ref', false);

  const branch = remoteRef.slice(11);
  const deleting = isDeletion(update);
  const creating = ZERO.test(update.remoteSha);

  if (landingRepo && branch.startsWith('land/') && !deleting)
    return result(branch, 'landing-required', false, false);

  const closed =
    (landingRepo || pullRequests) && DIRECT_PUSH_CLOSED.includes(branch);
  if (closed || config.ffOnlyBranches.includes(branch)) {
    // Protected history: no override may delete, create or rewrite it.
    if (deleting) return result(branch, 'protected-delete', false, false);
    if (creating) return result(branch, 'protected-create', false, false);
    if (closed) {
      if (landingRepo && branch === 'main')
        return result(branch, 'landing-required', false, false);
      const code = branch === 'main' ? 'pull-request-only' : 'no-direct-push';
      return result(branch, code, false, false);
    }
    return isAncestor(update.remoteSha, update.localSha)
      ? result(branch, 'ff-allowed', true)
      : result(branch, 'non-ff', false, false);
  }
  if (deleting) return result(branch, 'delete-allowed', true);
  // Before the lists below: none of them opens a rewrite here.
  if (
    pullRequests &&
    !creating &&
    !isAncestor(update.remoteSha, update.localSha)
  )
    return result(branch, 'branch-rewrite', false);
  if (config.allowBranches.some((pattern) => globMatch(pattern, branch)))
    return result(branch, 'allowlisted', true);
  if (config.existingOnlyPrefixes.some((prefix) => branch.startsWith(prefix)))
    return creating
      ? result(branch, 'existing-only', false)
      : result(branch, 'existing-allowed', true);
  if (creating) return result(branch, 'new-branch', true);
  return pullRequests || config.existingBranches === 'allow'
    ? result(branch, 'existing-allowed', true)
    : result(branch, 'existing-branch', false);
}

const reasons: Record<PushDecisionCode, string> = {
  'ff-allowed': 'fast-forward',
  allowlisted: 'allowlisted in ttr git guard config',
  'existing-allowed': 'updates an existing allowed branch',
  'delete-allowed': 'deletes a non-protected branch',
  'tag-allowed': 'tag push',
  'other-tag': 'is a tag that no release tool makes',
  'commit-text': 'brings commits with a co-author or AI line',
  'unknown-commits':
    'cannot be checked, this clone has no remote branches (run git fetch)',
  'new-branch': 'creates a new remote branch',
  'existing-branch': 'pushes a non-main branch',
  'branch-rewrite':
    'is not a fast-forward (fetch and add commits instead of rewriting it)',
  'non-ff': 'is not a fast-forward (fetch, rebase onto the remote, retry)',
  'pull-request-only': 'changes only through squash-merged pull requests',
  'landing-required': 'requires scripts/ci/land-main.mjs',
  'landing-verified': 'verified landing',
  'no-direct-push': 'takes no direct pushes',
  'protected-delete': 'would delete a protected branch',
  'protected-create': 'would create a protected branch',
  'existing-only': 'may only update an existing release branch',
  'non-branch-ref': 'pushes a ref outside refs/heads and refs/tags',
};

export const describeDecision = (decision: PushDecision) =>
  reasons[decision.code];

export const detailLines = ({ details = [] }: PushDecision) => [
  ...details.slice(0, 10).map((line) => `      ${line}`),
  ...(details.length > 10 ? [`      and ${details.length - 10} more`] : []),
];

export function refusalMessage(
  repo: string,
  refused: PushDecision[],
  machine: string,
  pullRequests = false
) {
  if (refused.every((decision) => decision.code === 'landing-required'))
    return `ttr git guard: ${refused.map(({ ref }) => ref).join(', ')} on ${repo} requires scripts/ci/land-main.mjs with approved commits and exact Test and Types verdicts before main.\n`;
  if (refused.every((decision) => decision.code === 'pull-request-only'))
    return `ttr git guard: main on ${repo} changes only through squash-merged pull requests; push a new branch and run gh pr create.\n`;
  const lines = refused.flatMap((decision) => [
    `  - ${decision.ref}: ${describeDecision(decision)}`,
    ...detailLines(decision),
  ]);
  if (refused.some((decision) => decision.code === 'commit-text'))
    lines.push('  Remove these lines from the commit messages and push again.');
  const overridable = refused.every((decision) => decision.overridable);
  return [
    `ttr git guard: push to ${repo} refused on ${machine}.`,
    ...lines,
    '',
    ...(repo === LANDING_REPO
      ? [
          'Use scripts/ci/land-main.mjs through the landing writer for routine changes.',
          'For changes requiring a pull request, use gh pr create.',
        ]
      : pullRequests
        ? [
            'New work branches and normal pushes to them are allowed. Changes reach',
            'main only through squash-merged pull requests: push a new branch and',
            'run gh pr create.',
          ]
        : [
            'New work branches are allowed. Coordinate main pushes in the landing queue.',
            'Use the direct-to-main flow: review locally, rebase onto origin/main,',
            'commit as the configured identity with a DCO sign-off, then',
            '`git push origin HEAD:main` (fast-forward only) and `bun git-sync`.',
          ]),
    overridable
      ? 'A real exception needs an explicit, logged, single-use override:\n  ttr git guard allow-once --kind push --repo ' +
        `${repo} --ref <branch> --reason "<why>" --approved-by <who>`
      : 'Protected-branch creation, rewrites and deletions cannot be overridden here.',
    '',
  ].join('\n');
}
