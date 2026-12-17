// The explicit override of the pre-push hook. It loads nothing else, so it also
// works in a checkout without `bun install`.

const PUSH_SKIP =
  'TUTURUUU_PRE_PUSH=0 TUTURUUU_PRE_PUSH_REASON="<gate receipt or reason>" git push ...';

function pushSkip(env) {
  if (env.TUTURUUU_PRE_PUSH !== '0') return null;
  const reason = env.TUTURUUU_PRE_PUSH_REASON?.trim();
  return reason
    ? { run: false, reason: `TUTURUUU_PRE_PUSH=0, reason: ${reason}` }
    : {
        run: false,
        failed: true,
        reason:
          'TUTURUUU_PRE_PUSH=0 needs TUTURUUU_PRE_PUSH_REASON set to a gate receipt path or a short reason',
      };
}

// What a push prints when its checks do not run.
function notRun({ failed, reason }) {
  if (failed)
    return `check:changed refused: ${reason}. To push without checks: ${PUSH_SKIP}`;
  return reason === 'nothing to check'
    ? 'check:changed: nothing to check.'
    : `check:changed: NOT CHECKED - ${reason}. This push has no local result.`;
}

module.exports = { notRun, pushSkip };
