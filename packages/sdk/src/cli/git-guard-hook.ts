import { spawnSync } from 'node:child_process';
import {
  gitGuardHome,
  isGuardedRepo,
  readGitGuardConfig,
  repoSlugFromRemote,
  takesPullRequests,
} from './git-guard-config';
import { newAttributionLines } from './git-guard-commits';
import { appendGuardLog, consumeOverride } from './git-guard-log';
import {
  detailLines,
  evaluatePush,
  isDeletion,
  parsePrePushInput,
  type PushDecision,
  refusalMessage,
} from './git-guard-policy';

export function gitIsAncestor(cwd: string) {
  return (older: string, newer: string) =>
    spawnSync('git', ['merge-base', '--is-ancestor', older, newer], {
      cwd,
      stdio: 'ignore',
    }).status === 0;
}

/** Adds the co-author and AI lines a branch update would bring to `repo`. */
function withCommitTexts(
  decision: PushDecision,
  cwd: string,
  repo: string
): PushDecision {
  const { allowed, overridable, update } = decision;
  if (
    !update.remoteRef.startsWith('refs/heads/') ||
    isDeletion(update) ||
    !(allowed || overridable)
  )
    return decision;
  const details = newAttributionLines(cwd, repo, update);
  if (details?.length === 0) return decision;
  const found = { ...decision, details: details ?? [] };
  // Another refusal keeps its own reason; the lines are shown with it.
  if (!allowed) return found;
  const code = details ? 'commit-text' : 'unknown-commits';
  return { ...found, allowed: false, overridable: true, code };
}

/**
 * Run the pre-push guard. Returns the exit code for the hook; writes the
 * refusal to `stderr`. Every refusal, override consumption and guarded allow
 * is appended to the guard log. Non-guarded remotes return 0 untouched.
 */
export async function runPrePushGuard(options: {
  remoteName?: string;
  remoteUrl?: string;
  input: string;
  cwd?: string;
  home?: string;
  stderr?: (text: string) => void;
  isAncestor?: (older: string, newer: string) => boolean;
}) {
  const home = options.home ?? gitGuardHome();
  const cwd = options.cwd ?? process.cwd();
  const stderr = options.stderr ?? ((text) => process.stderr.write(text));
  const config = await readGitGuardConfig(home);
  if (!config?.enabled) return 0;
  const repo =
    repoSlugFromRemote(options.remoteUrl) ??
    repoSlugFromRemote(options.remoteName);
  if (!isGuardedRepo(config, repo)) return 0;

  const decisions = evaluatePush(
    config,
    parsePrePushInput(options.input),
    options.isAncestor ?? gitIsAncestor(cwd),
    repo
  );
  const pullRequests = takesPullRequests(config, repo);
  const refused = [];
  for (const evaluated of decisions) {
    const decision = pullRequests
      ? withCommitTexts(evaluated, cwd, repo!)
      : evaluated;
    const base = {
      kind: 'push' as const,
      machine: config.machine,
      repo: repo!,
      ref: decision.ref,
      code: decision.code,
      ...(isDeletion(decision.update)
        ? { sha: decision.update.remoteSha }
        : {}),
      cwd,
    };
    if (decision.allowed) {
      await appendGuardLog({ event: 'allowed', ...base }, home);
      continue;
    }
    const override = decision.overridable
      ? await consumeOverride(
          { kind: 'push', repo: repo!, ref: decision.ref },
          { machine: config.machine, cwd },
          home
        )
      : null;
    if (override) {
      stderr(
        `ttr git guard: ${decision.ref} allowed once by override ${override.id} (approved by ${override.approvedBy}: ${override.reason}).\n${detailLines(
          decision
        )
          .map((line) => `${line}\n`)
          .join('')}`
      );
      continue;
    }
    await appendGuardLog({ event: 'refused', ...base }, home);
    refused.push(decision);
  }
  if (!refused.length) return 0;
  stderr(refusalMessage(repo!, refused, config.machine, pullRequests));
  return 1;
}
