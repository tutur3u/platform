import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { assertGitHubAncestor } from './independent-release-ci.mjs';

const SHA = /^[0-9a-f]{40}$/u;

export function createQualifiedAncestry(AdmissionBlocked) {
  return function qualifiedAncestry(
    { candidateSha, liveSha, recordedSha, queuedShas },
    git = (args) =>
      spawnSync('git', args, { encoding: 'utf8', timeout: 10_000 })
  ) {
    if (
      !SHA.test(candidateSha) ||
      !SHA.test(liveSha) ||
      !Array.isArray(queuedShas) ||
      queuedShas.length > 20 ||
      queuedShas.some((sha) => typeof sha !== 'string' || !SHA.test(sha))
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
  };
}

/**
 * Builds an atomic compare-and-set payload `{ observedCurrentSha, ancestryProof }`
 * for production coordinator `create` and `claim` requests.
 *
 * Activates when `OBSERVED_CURRENT_SHA` is supplied (e.g., from Main-follow's
 * `observed_current_sha` dispatch input), when `DC_CAS_INITIAL === 'true'`
 * (explicit first-deploy CAS with `observedCurrentSha: null`), or when
 * `DC_ENFORCE_CAS === 'true'` (reads `GET /ready` from the coordinator).
 */
export async function buildCasProof({ env, config, readReady, gh }) {
  if (config.environment !== 'production') return undefined;
  const rawObserved = env.OBSERVED_CURRENT_SHA;
  const hasExplicitObserved =
    rawObserved !== undefined && rawObserved !== null && rawObserved !== '';
  const explicitInitial = env.DC_CAS_INITIAL === 'true';
  const enforceLookup = env.DC_ENFORCE_CAS === 'true';
  if (!hasExplicitObserved && !explicitInitial && !enforceLookup) {
    return undefined;
  }

  const candidateSha = config.candidateSha;
  assert.match(
    candidateSha ?? '',
    SHA,
    'CAS requires a full 40-hex candidate SHA'
  );

  let observedCurrentSha = null;
  if (hasExplicitObserved) {
    const trimmed = String(rawObserved).trim();
    assert.match(trimmed, SHA, 'OBSERVED_CURRENT_SHA must be a 40-hex SHA');
    observedCurrentSha = trimmed;
  } else if (enforceLookup && !explicitInitial) {
    const ready = await readReady();
    if (!ready?.ok) {
      throw new Error(
        `CAS /ready lookup failed (${ready?.status ?? 0} ${ready?.body?.error ?? ''})`.trim()
      );
    }
    const current = ready.body?.currentSha ?? null;
    if (current !== null) {
      assert.match(current, SHA, 'Coordinator /ready currentSha is invalid');
    }
    observedCurrentSha = current;
  }

  if (observedCurrentSha === null) {
    return { observedCurrentSha: null };
  }
  if (observedCurrentSha === candidateSha) {
    return {
      observedCurrentSha,
      ancestryProof: {
        baseSha: observedCurrentSha,
        headSha: candidateSha,
        status: 'identical',
      },
    };
  }
  assertGitHubAncestor(
    observedCurrentSha,
    candidateSha,
    gh,
    'A newer release is already current'
  );
  return {
    observedCurrentSha,
    ancestryProof: {
      baseSha: observedCurrentSha,
      headSha: candidateSha,
      status: 'ahead',
    },
  };
}
