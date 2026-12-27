import { spawnSync } from 'node:child_process';
import { repoSlugFromRemote } from './git-guard-config';
import type { PushUpdate } from './git-guard-policy';

const TOOLS =
  'claude|anthropic|codex|openai|chatgpt|gpt[-\\w.]*|copilot|gemini|cursor|grok|devin|windsurf|aider';
// Trailers that credit someone. Others, such as "Caused-by", name a cause.
const CREDITS =
  'signed[-_ ]off|reviewed|acked|tested|reported|suggested|helped|written|created|made';
const ATTRIBUTION = [
  /^\s*co[-_ ]?(?:authored|developed)[-_ ]?by\s*:/iu,
  /^\s*(?:(?:ai[-_ ]?)?assisted|generated)[-_ ]?(?:by|with|using|via)\s*:/iu,
  new RegExp(`^\\s*(?:${CREDITS})[-_ ]by\\s*:.*\\b(?:${TOOLS})\\b`, 'iu'),
  new RegExp(`^\\s*made[-_ ]with\\s*:.*\\b(?:${TOOLS})\\b`, 'iu'),
  new RegExp(
    `^\\s*(?:${TOOLS})-(?:session|task|thread|conversation|chat|run|model|agent)(?:-(?:id|url|link))?\\s*:`,
    'iu'
  ),
];
const GENERATED =
  /^([^\p{L}]*)(generated|written|made) (?:with|by|using|via) (.{1,120})$/iu;
const LIST_ITEM = /^[-*]\s+/u;
const TOOL_FIRST = new RegExp(`^[^\\p{L}]*(?:${TOOLS})\\b`, 'iu');

/** Co-author and AI credit lines of a commit message. */
export function attributionLines(message: string) {
  return message.split(/\r?\n/u).filter((line) => {
    if (ATTRIBUTION.some((pattern) => pattern.test(line))) return true;
    const credit = GENERATED.exec(line.trim().replace(LIST_ITEM, ''));
    // A plain lowercase "generated with ..." is wrapped prose, not a credit.
    if (!credit || (!credit[1] && /^\p{Ll}/u.test(credit[2]!))) return false;
    return TOOL_FIRST.test(credit[3]!);
  });
}

function git(cwd: string, args: string[]) {
  const result = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  return result;
}

/** Names of the remotes of this clone that point to `repo`. */
function remotesOf(cwd: string, repo: string) {
  const names = git(cwd, ['remote']).stdout.split('\n').filter(Boolean);
  return names.filter(
    (name) =>
      repoSlugFromRemote(
        git(cwd, ['remote', 'get-url', '--push', name]).stdout.trim()
      ) === repo
  );
}

/**
 * Attribution lines in the commits this branch update brings to `repo`, as
 * "<commit>: <line>". Commits a remote-tracking branch already holds are on
 * GitHub and are not read. `null` when this clone has neither such a branch
 * nor the commit the remote branch points to, so new commits cannot be told
 * from old ones.
 */
export function newAttributionLines(
  cwd: string,
  repo: string,
  update: PushUpdate
): string[] | null {
  const known = remotesOf(cwd, repo).filter(
    (name) =>
      git(cwd, ['for-each-ref', '--count=1', `refs/remotes/${name}/`]).stdout
  );
  // A stale clone does not have the remote commit yet.
  const base =
    !/^0+$/u.test(update.remoteSha) &&
    git(cwd, ['cat-file', '-e', `${update.remoteSha}^{commit}`]).status === 0
      ? [update.remoteSha]
      : [];
  if (!known.length && !base.length) return null;
  const log = git(cwd, [
    'log',
    '-z',
    '--format=%H%n%B',
    update.localSha,
    '--not',
    ...base,
    ...known.map((name) => `--remotes=${name}`),
    '--',
  ]);
  if (log.status !== 0)
    throw new Error(`git log could not read the new commits: ${log.stderr}`);
  return log.stdout
    .split('\0')
    .filter(Boolean)
    .flatMap((entry) => {
      const [sha, ...lines] = entry.split('\n');
      return attributionLines(lines.join('\n')).map(
        (line) => `${sha!.slice(0, 12)}: ${line.trim().slice(0, 120)}`
      );
    });
}
