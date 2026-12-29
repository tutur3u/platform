import { execFileSync, spawnSync } from 'node:child_process';
import {
  gitGuardHome,
  isGuardedRepo,
  readGitGuardConfig,
  repoSlugFromRemote,
  takesPullRequests,
} from './git-guard-config';
import { attributionLines, newAttributionLines } from './git-guard-commits';
import { appendGuardLog, consumeOverride } from './git-guard-log';
import {
  detailLines,
  evaluatePush,
  isDeletion,
  LANDING_REPO,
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

// Git supplies the old main tip in the pre-push record. Check that exact
// range, even though the temporary remote branch already contains its commits.
async function checkLanding(
  decision: PushDecision,
  cwd: string
): Promise<PushDecision> {
  const { localSha: head, remoteSha } = decision.update;
  const main = decision.ref === 'main';
  const candidate = /^land\/([a-f0-9]{40})-([a-f0-9]{40})$/u.exec(decision.ref);
  if (!main && (!/^0{40}$/u.test(remoteSha) || candidate?.[2] !== head))
    return decision;
  const base = main ? remoteSha : candidate![1]!;
  if (!process.env.TTR_LANDING_SOURCES) return decision;

  const read = (command: string, args: string[]) =>
    execFileSync(command, args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 16 * 1024 * 1024,
      timeout: 20_000,
    });
  const git = (args: string[]) =>
    read('git', ['--no-replace-objects', ...args]);
  const api = (path: string) =>
    JSON.parse(
      read('gh', [
        'api',
        '--hostname',
        'github.com',
        `repos/${LANDING_REPO}/${path}`,
      ])
    );
  try {
    const { verifyLandingRange, verifyLandingApprovals, verifyLanding } =
      await import('./git-guard-landing.mjs');
    if (
      verifyLandingRange({ base, head, git }) !== true ||
      verifyLandingApprovals({ base, head, git }) !== true
    )
      return decision;
    const texts = git(['log', '-z', '--format=%B', `${base}..${head}`, '--']);
    if (!texts) return decision;
    const details = texts.split('\0').flatMap(attributionLines);
    if (details.length) return { ...decision, code: 'commit-text', details };
    if (main && verifyLanding({ base, head, api }) !== true) return decision;
    return { ...decision, allowed: true, code: 'landing-verified' };
  } catch {
    // No fallback to an override, and never echo API or approval contents.
    return decision;
  }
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
    const decision =
      evaluated.code === 'landing-required' && decisions.length === 1
        ? await checkLanding(evaluated, cwd)
        : pullRequests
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
        : decision.code === 'landing-verified'
          ? { sha: decision.update.localSha }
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
