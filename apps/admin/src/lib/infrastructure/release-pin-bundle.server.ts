import 'server-only';
import {
  type CoordinatorConfig,
  CoordinatorRequestError,
  createCoordinatorClient,
  readCoordinatorConfig,
} from './deploy-coordinator';
import type { CandidateSummary } from './release-candidates';
import {
  buildPinBundle,
  type CiFence,
  type PinRegistration,
  parseCiFence,
  parseCiRegistration,
  type ReleasePinBundle,
} from './release-pin-bundle';

type Fetch = typeof globalThis.fetch;

const failure = (error: unknown) =>
  error instanceof CoordinatorRequestError ? error.code : 'COORDINATOR_ERROR';

/**
 * Joins each shown candidate with its coordinator CI registration: at most
 * one status read plus one registration read per candidate (four in all),
 * none charged to the coordinator budget. Any failure reads as unavailable.
 * `operator` must come from a server-side permission check.
 */
export async function getReleasePinBundles({
  actor,
  candidates,
  operator,
  config = readCoordinatorConfig(),
  fetchImpl,
}: {
  actor: string;
  candidates: CandidateSummary[];
  operator: boolean;
  config?: CoordinatorConfig | null;
  fetchImpl?: Fetch;
}): Promise<{ fence: CiFence; bundles: ReleasePinBundle[] }> {
  if (!config)
    return {
      fence: { kind: 'unconfigured' },
      bundles: candidates.map((summary) =>
        buildPinBundle(summary, { kind: 'unconfigured' }, operator)
      ),
    };
  const client = createCoordinatorClient(config, actor, fetchImpl);
  const [fence, ...registrations] = await Promise.all([
    client.ciStatus().then(parseCiFence, (error: unknown) => ({
      kind: 'unavailable' as const,
      code: failure(error),
    })),
    ...candidates.map((summary): Promise<PinRegistration> =>
      client.ciRegistration(summary.sha).then(
        (json) => parseCiRegistration(summary.sha, json),
        (error: unknown) =>
          error instanceof CoordinatorRequestError &&
          error.status === 404 &&
          error.code === 'NOT_FOUND'
            ? { kind: 'absent' }
            : { kind: 'unavailable', code: failure(error) }
      )
    ),
  ]);
  const status = fence as CiFence;
  // The coordinator answers a rejected operator token with the same 404 as a
  // missing registration, so `absent` holds only once the status read proved
  // the token works.
  const trusted = status.kind === 'running' || status.kind === 'stopped';
  return {
    fence: status,
    bundles: candidates.map((summary, index) => {
      const registration: PinRegistration = registrations[index] ?? {
        kind: 'unavailable',
        code: 'MISSING',
      };
      return buildPinBundle(
        summary,
        registration.kind === 'absent' && !trusted
          ? { kind: 'unavailable', code: 'COORDINATOR_UNVERIFIED' }
          : registration,
        operator
      );
    }),
  };
}
