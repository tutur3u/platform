// Upskii qualification: the candidate must descend from live production and
// sit on main before the coordinator grants a production lease.
import { spawnSync } from 'node:child_process';

export class AdmissionBlocked extends Error {}

const commitSha = /^[0-9a-f]{40}$/;

export function qualifiedAncestry(
  { candidateSha, liveSha, recordedSha, queuedShas },
  git = (args) => spawnSync('git', args, { encoding: 'utf8', timeout: 10_000 })
) {
  if (
    !commitSha.test(candidateSha) ||
    !commitSha.test(liveSha) ||
    !Array.isArray(queuedShas) ||
    queuedShas.length > 20 ||
    queuedShas.some((sha) => typeof sha !== 'string' || !commitSha.test(sha))
  )
    throw new AdmissionBlocked('INVALID_QUALIFICATION_ANCHORS');
  if (recordedSha !== null && recordedSha !== liveSha)
    throw new AdmissionBlocked('LIVE_SHA_NEEDS_RECONCILIATION');

  const head = git(['rev-parse', 'HEAD']);
  const shallow = git(['rev-parse', '--is-shallow-repository']);
  if (
    head.status !== 0 ||
    head.stdout.trim() !== candidateSha ||
    shallow.status !== 0 ||
    shallow.stdout.trim() !== 'false'
  )
    throw new AdmissionBlocked('QUALIFICATION_REQUIRES_EXACT_FULL_CHECKOUT');

  const includes = (ancestor, descendant) => {
    const result = git(['merge-base', '--is-ancestor', ancestor, descendant]);
    if (result.status !== 0 && result.status !== 1)
      throw new AdmissionBlocked('QUALIFICATION_ANCESTRY_UNAVAILABLE');
    return result.status === 0;
  };
  if (!includes(candidateSha, 'origin/main'))
    throw new AdmissionBlocked('QUALIFIED_CANDIDATE_OFF_MAIN');
  const coveredByLive = includes(candidateSha, liveSha);
  if (coveredByLive) return { liveSha, ancestors: [], coveredByLive };
  if (!includes(liveSha, candidateSha))
    throw new AdmissionBlocked('QUALIFIED_CANDIDATE_DIVERGED');

  const needed = new Set(queuedShas);
  needed.delete(liveSha);
  const ancestors = [
    liveSha,
    ...[...needed].filter((sha) => includes(sha, candidateSha)),
  ];
  return { liveSha, ancestors, coveredByLive };
}
