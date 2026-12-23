// GH-446 rollback floor (Desk e E195(3), 19 Dec 2026; E17 and E46). An
// automatic rollback restores the pre-image a publish captured before it
// moved traffic. While the signer switch is being proven, that pre-image may
// predate the E46 floor or the step-4 signer secret, and restoring it would
// cross the switch. Every automatic production rollback asks this guard
// right before its write: serving-workers, satellite, wave-1, Tasks
// (GH-1655), the web-vinext families' publish restore and operator rollback
// (GH-1656, web-vinext-rollback-guard.mjs), and the Meet frontend and
// Mastermind failure restores (GH-1664, void-cf-rollback-guard.mjs). Meet
// Realtime has no automatic restore: its failure needs manual recovery.
// It allows the write only when both hold:
//   (i)  the pre-image's source SHA is the floor or a descendant of it;
//   (ii) the pre-image version binds APP_COORDINATION_TOKEN_SIGNER, so it is
//        at or after that Worker's step-4 signer version.
// An unknown, unreadable or failed check refuses. A refused rollback writes
// nothing: the candidate stays in place and the release fixes forward, or an
// operator restores the old version after an independent review. Set the switch to
// false only in its own reviewed, Desk-ACKed change.
export const ROLLBACK_FLOOR_GUARD_ACTIVE = true;
export const ROLLBACK_SOURCE_FLOOR = '1647144d9ff0d779e80a4aae6ef11c7ece95655d';
export const ROLLBACK_SIGNER_SECRET = 'APP_COORDINATION_TOKEN_SIGNER';

const SHA = /^[a-f0-9]{40}$/u;

export class RollbackRefusedError extends Error {
  constructor(reason) {
    super(
      `Automatic rollback refused by the GH-446 E17/E46 guard: ${reason}. ` +
        'Nothing was rolled back; the candidate stays in place. Fix forward, ' +
        "or restore the receipt's rollbackVersion by hand after an " +
        'independent review for this Worker.'
    );
    this.name = 'RollbackRefusedError';
    this.reason = reason;
  }
}

/** True only when the version detail lists the signer as a secret binding. */
export function holdsSigner(version) {
  const bindings = version?.resources?.bindings;
  return (
    Array.isArray(bindings) &&
    bindings.some(
      (binding) =>
        binding?.name === ROLLBACK_SIGNER_SECRET &&
        binding?.type === 'secret_text'
    )
  );
}

/**
 * Throws RollbackRefusedError unless the pre-image passes both checks.
 * `isDescendant(floor, sha)` must resolve to exactly true; `readVersion(id)`
 * returns the provider's version detail.
 */
export async function assertRollbackAllowed({
  sourceSha,
  versionId,
  isDescendant,
  readVersion,
  unknownSource = 'the pre-image source SHA is unknown',
  active = ROLLBACK_FLOOR_GUARD_ACTIVE,
}) {
  if (active === false) return;
  let reason;
  try {
    if (typeof sourceSha !== 'string' || !SHA.test(sourceSha))
      reason = unknownSource;
    else if ((await isDescendant(ROLLBACK_SOURCE_FLOOR, sourceSha)) !== true)
      reason = `pre-image source ${sourceSha} is not ${ROLLBACK_SOURCE_FLOOR} or a descendant of it`;
    else if (typeof versionId !== 'string' || versionId === '')
      reason = 'the pre-image version is unknown';
    else if (!holdsSigner(await readVersion(versionId)))
      reason = `pre-image version ${versionId} does not bind ${ROLLBACK_SIGNER_SECRET}`;
  } catch {
    reason = 'the pre-image could not be read';
  }
  if (reason !== undefined) throw new RollbackRefusedError(reason);
}

/**
 * The serving-workers and satellite guard. The pre-image is the version the
 * publish recorded as `rollbackVersion`, and its source is the live build the
 * `source` step recorded: the origin's build-info commit, not the version's
 * annotation. Check (ii) reads the real `rollbackVersion`, so a mismatched
 * origin cannot pass on its own; a baseline whose build is unreadable or
 * hand-uploaded never gets an automatic rollback (fail-closed by design). A
 * hand upload pinned without a commit has another app's build-info, so its
 * source is unknown here, even when a later secret write bound the signer.
 * Ancestry comes from the job's full-depth checkout.
 */
export function rollbackFloorGuard({ cf, worker, receipt, isAncestor }) {
  const last = (name) => receipt?.steps?.findLast(({ step }) => step === name);
  const foreignBuild = () => {
    const pin = last('hand-uploaded-baseline-accepted');
    return pin !== undefined && pin.commit === undefined;
  };
  return () =>
    assertRollbackAllowed({
      ...(foreignBuild()
        ? {
            unknownSource:
              'the pre-image is a hand upload and its source is unknown',
          }
        : { sourceSha: last('source')?.live }),
      versionId: receipt?.rollbackVersion,
      isDescendant: async (ancestor, descendant) =>
        typeof isAncestor === 'function' &&
        (await isAncestor(ancestor, descendant)) === true,
      readVersion: (id) => cf.versionDetail(worker, id),
    });
}

/** A guard that refuses every rollback for `reason`. */
export function refuseRollback(reason) {
  return async () => {
    throw new RollbackRefusedError(reason);
  };
}

/** Refuses every rollback: the default when no guard was wired in. */
export const refuseUnguardedRollback = refuseRollback(
  'no rollback floor guard is configured'
);
