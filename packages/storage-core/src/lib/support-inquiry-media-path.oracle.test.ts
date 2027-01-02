import { differs, oracleProperty, pass } from '@tanstack/oracles';
import {
  authorizeSupportInquiryMediaRequester,
  collectAllowedSupportInquiryMediaPaths,
  evaluateSupportInquiryMediaAccess,
  type SupportInquiryMediaDecision,
  validateSupportInquiryMediaPath,
} from './support-inquiry-media-path';
import {
  materializePath,
  materializeStoredImages,
  predictSupportInquiryOutcome,
  resolveInquiryId,
  resolveInquiryIdCollides,
  resolveOwnerUserId,
  resolveRequester,
  SI_CONSTRUCTED_HISTORIES,
  SI_DECLARED_STATES,
  supportInquiryCaseArbitrary,
} from './support-inquiry-media-path.oracle-model';

const DECLARED_STATE_SET = new Set<string>(SI_DECLARED_STATES);

interface InquiryMediaObservation {
  authOk: unknown;
  authReason: unknown;
  decisionOk: unknown;
  decisionVerdict: string;
  storagePath: string | null;
  validateOnlyOk: unknown;
  validateOnlyVerdict: string;
  allowedSetSize: number;
}

function formatDecision(decision: SupportInquiryMediaDecision): string {
  return decision.ok === true
    ? `allowed:${String(decision.prefixKind)}`
    : `denied:${String(decision.reason)}`;
}

function corruptResult(
  patch: Partial<InquiryMediaObservation>
): (
  trace: ReadonlyArray<{ checkpoint: string; value: unknown }>
) => Array<{ checkpoint: string; value: unknown }> {
  return (trace) =>
    trace.map((entry) =>
      entry.checkpoint === 'result'
        ? {
            ...entry,
            value: { ...(entry.value as InquiryMediaObservation), ...patch },
          }
        : entry
    );
}

oracleProperty({
  id: 'support-inquiry-media-path-scope',
  owns: ['src/lib/support-inquiry-media-path.ts'],
  law: {
    statement:
      'Support inquiry attachment signing permits only the authenticated inquiry creator and verified staff on rows with a non-null creator_id, enforces membership against required storedImages (treating null as empty), strictly rejects unsafe path syntax, scopes slash-containing paths to the row creator_id or non-colliding inquiry_id prefix, resolves bare legacy single-segment filenames exclusively to ${row.id}/${name} when inquiry_id does not collide with an existing user id (failing closed on collision lookup error), and rejects lookalike/foreign prefixes without root-first or unchecked fallback signing.',
    authority:
      'Security Desk binding ruling G1/G4 + Addendum 2 for support_inquiries media-urls signer scope; support access decision of 31 Dec 2026 for verified staff',
    limits:
      'Verifies the shared framework-free path, listing, user-id collision, and requester decision predicate in storage-core. HTTP route integration, public.users/auth.users lookup fail-closed behavior, transport encoding, and logging redaction are verified in apps/web route tests and hand mutants.',
  },
  histories: {
    arbitrary: supportInquiryCaseArbitrary,
    runs: 350,
    fixedSeeds: [20261206],
    states: SI_DECLARED_STATES,
    constructed: SI_CONSTRUCTED_HISTORIES,
  },
  model: (history) => predictSupportInquiryOutcome(history),
  driver: async (history, observe) => {
    const requester = resolveRequester(
      history.requesterKind,
      history.ownerKind
    );
    const inquiryId = resolveInquiryId(
      history.inquiryIdKind,
      history.ownerKind,
      history.collisionKind
    );
    const creatorId = resolveOwnerUserId(history.ownerKind);
    const inquiryIdCollidesWithUser = resolveInquiryIdCollides(
      history.collisionKind
    );
    const requestedPath = materializePath(history);
    const storedImages = materializeStoredImages(history);

    try {
      const auth = authorizeSupportInquiryMediaRequester({
        requester,
        inquiryId,
        creatorId,
      });
      const decision = evaluateSupportInquiryMediaAccess({
        requester,
        inquiry: {
          inquiryId,
          creatorId,
          storedImages,
          inquiryIdCollidesWithUser,
        },
        requestedPath,
      });
      const validateOnly = validateSupportInquiryMediaPath({
        inquiryId,
        creatorId,
        mediaPath: requestedPath,
        inquiryIdCollidesWithUser,
      });
      const allowedSet = collectAllowedSupportInquiryMediaPaths({
        inquiryId,
        creatorId,
        storedImages,
        inquiryIdCollidesWithUser,
      });

      const decisionVerdict = formatDecision(decision);
      if (DECLARED_STATE_SET.has(decisionVerdict)) {
        observe('reach', decisionVerdict);
      }
      observe('driver_error', null);
      observe('result', {
        authOk: auth.ok,
        authReason: auth.ok ? null : auth.reason,
        decisionOk: decision.ok,
        decisionVerdict,
        storagePath: decision.ok ? (decision.storagePath ?? null) : null,
        validateOnlyOk: validateOnly.ok,
        validateOnlyVerdict: formatDecision(validateOnly),
        allowedSetSize: allowedSet.size,
      } satisfies InquiryMediaObservation);
    } catch (error) {
      observe(
        'driver_error',
        error instanceof Error ? error.message : String(error)
      );
    }
  },
  check: (_history, trace, expected) => {
    const driverErr = trace.find((o) => o.checkpoint === 'driver_error')?.value;
    const errDiff = differs(
      'driver_error',
      'SI-no-throw',
      driverErr ?? null,
      null
    );
    if (errDiff) return errDiff;

    const obs = trace.find((o) => o.checkpoint === 'result')?.value as
      | InquiryMediaObservation
      | undefined;
    if (!obs) {
      return differs('trace', 'SI-trace-complete', obs, 'present')!;
    }

    const expectedAuthReason =
      expected.decisionVerdict === 'denied:unauthenticated'
        ? 'unauthenticated'
        : expected.decisionVerdict === 'denied:invalid_inquiry_id'
          ? 'invalid_inquiry_id'
          : expected.decisionVerdict === 'denied:missing_creator'
            ? 'missing_creator'
            : expected.decisionVerdict === 'denied:forbidden_requester'
              ? 'forbidden_requester'
              : null;
    const expectedAuthOk = expectedAuthReason === null;
    const expectedDecisionOk = expected.decisionVerdict.startsWith('allowed:');
    const expectedValidateOnlyOk =
      expected.validateOnlyVerdict.startsWith('allowed:');

    const checks: Array<ReturnType<typeof differs>> = [
      differs('authOk', 'SI-auth-ok', obs.authOk, expectedAuthOk),
      differs(
        'authReason',
        'SI-auth-reason',
        obs.authReason,
        expectedAuthReason
      ),
      differs(
        'decisionOk',
        'SI-decision-ok',
        obs.decisionOk,
        expectedDecisionOk
      ),
      differs(
        'decisionVerdict',
        'SI-decision-verdict',
        obs.decisionVerdict,
        expected.decisionVerdict
      ),
      differs(
        'storagePath',
        'SI-storage-path',
        obs.storagePath,
        expected.storagePath
      ),
      differs(
        'validateOnlyOk',
        'SI-validate-only-ok',
        obs.validateOnlyOk,
        expectedValidateOnlyOk
      ),
      differs(
        'validateOnlyVerdict',
        'SI-validate-only',
        obs.validateOnlyVerdict,
        expected.validateOnlyVerdict
      ),
      differs(
        'allowedSetSize',
        'SI-allowed-set-size',
        obs.allowedSetSize,
        expected.allowedSetSize
      ),
    ];

    return checks.find((verdict) => verdict !== undefined) ?? pass;
  },
  calibrations: [
    {
      name: 'rejects_corrupted_foreign_user_prefix_allowed',
      law: 'SI-decision-verdict',
      history: { constructed: 'creator_foreign_user_prefix_denied' },
      corrupt: corruptResult({ decisionVerdict: 'allowed:creator' }),
    },
    {
      name: 'rejects_corrupted_traversal_allowed',
      law: 'SI-decision-verdict',
      history: { constructed: 'creator_traversal_dotdot_denied' },
      corrupt: corruptResult({ decisionVerdict: 'allowed:creator' }),
    },
    {
      name: 'rejects_corrupted_root_first_bare_path',
      law: 'SI-storage-path',
      history: { constructed: 'creator_bare_legacy_allowed' },
      corrupt: corruptResult({ storagePath: 'photo shot.png' }),
    },
    {
      name: 'rejects_corrupted_null_creator_allowed',
      law: 'SI-decision-verdict',
      history: { constructed: 'null_creator_denied' },
      corrupt: corruptResult({ decisionVerdict: 'allowed:creator' }),
    },
    {
      name: 'rejects_corrupted_user_id_collision_allowed',
      law: 'SI-decision-verdict',
      history: {
        constructed: 'creator_row_id_equals_foreign_user_legacy_denied',
      },
      corrupt: corruptResult({ decisionVerdict: 'allowed:legacy_inquiry' }),
    },
    {
      name: 'rejects_corrupted_stored_images_null_allowed',
      law: 'SI-decision-verdict',
      history: { constructed: 'creator_stored_images_null_denied' },
      corrupt: corruptResult({ decisionVerdict: 'allowed:creator' }),
    },
  ],
});
