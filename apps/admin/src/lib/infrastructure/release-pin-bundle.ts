import {
  type CandidateSummary,
  RELEASE_CANDIDATE_PREFIX,
  RELEASE_CANDIDATE_REPO,
  REQUIRED_WORKFLOW_FILES,
} from './release-candidates';

// A release-pin bundle joins one candidate's GitHub evidence with the
// deployment coordinator's CI registration for the same SHA and lists the
// release controls an operator has. The panel never dispatches or promotes:
// every control is a command for the production owner's own credentials, or
// a recorded missing contract. Every unknown reads as blocked, never ready.
// See apps/docs/build/devops/release-candidates.mdx#admin-panel.

const SHA = /^[0-9a-f]{40}$/;
const CLOSURE_KEY = /^[0-9a-f]{1,64}$/;

export type PinRegistrationEntry = {
  file: string;
  run: boolean | null;
  closureKey: string | null;
};

export type PinRegistration =
  | { kind: 'unconfigured' }
  | { kind: 'unavailable'; code: string }
  | { kind: 'absent' }
  | {
      kind: 'registered';
      runId: number;
      runAttempt: number;
      logsUrl: string | null;
      registeredAt: string;
      entries: PinRegistrationEntry[];
    };

export type CiFence =
  | { kind: 'unconfigured' }
  | { kind: 'unavailable'; code: string }
  | { kind: 'running' }
  | { kind: 'stopped'; reason: string | null };

export type PinGateState = 'pass' | 'block' | 'pending';
export type PinGate = {
  id: 'required_ci' | 'cron_artifact';
  state: PinGateState;
};

export type PinControl =
  | { id: 'nominate' | 'status_pass'; kind: 'command'; command: string }
  | {
      id: 'promote';
      kind: 'blocked';
      reason: 'required_ci' | 'cron_artifact';
    }
  | {
      id: 'promote' | 'panel_dispatch' | 'pin_record';
      kind: 'missing_contract';
      contract: 'git_sync_pin' | 'admin_dispatch' | 'coordinator_pins';
    };

export type ReleasePinBundle = {
  sha: string;
  ref: string;
  summary: CandidateSummary;
  gates: PinGate[];
  registration: PinRegistration;
  controls: PinControl[] | null;
};

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

const positive = (value: unknown) =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0
    ? value
    : null;

/**
 * Reads `GET /v1/ci/main/registrations/:sha`. Anything that is not exactly a
 * registration of this SHA reads as unavailable, so a malformed or foreign
 * answer can never stand in for the pin's plan.
 */
export function parseCiRegistration(
  sha: string,
  json: unknown
): PinRegistration {
  const body = record(json);
  const runId = positive(body?.runId);
  const runAttempt = positive(body?.runAttempt);
  const registeredAt = body?.registeredAt;
  if (
    !body ||
    body.sha !== sha ||
    !runId ||
    !runAttempt ||
    typeof registeredAt !== 'number' ||
    !Number.isFinite(registeredAt) ||
    !Array.isArray(body.plan)
  )
    return { kind: 'unavailable', code: 'REGISTRATION_MALFORMED' };
  const plan = new Map<string, PinRegistrationEntry>();
  for (const value of body.plan) {
    const entry = record(value);
    if (typeof entry?.workflow !== 'string') continue;
    plan.set(entry.workflow, {
      file: entry.workflow,
      run: typeof entry.run === 'boolean' ? entry.run : null,
      closureKey:
        typeof entry.closureKey === 'string' &&
        CLOSURE_KEY.test(entry.closureKey)
          ? entry.closureKey
          : null,
    });
  }
  const logsUrl = typeof body.logsUrl === 'string' ? body.logsUrl : '';
  return {
    kind: 'registered',
    runId,
    runAttempt,
    // Only link to this repository's runs on GitHub.
    logsUrl: logsUrl.startsWith(
      `https://github.com/${RELEASE_CANDIDATE_REPO}/actions/runs/`
    )
      ? logsUrl
      : null,
    registeredAt: new Date(registeredAt).toISOString(),
    // Only the required set is shown; a workflow the plan omits keeps no key.
    entries: REQUIRED_WORKFLOW_FILES.map(
      (file) => plan.get(file) ?? { file, run: null, closureKey: null }
    ),
  };
}

/** Reads `GET /v1/ci/main`; only an explicit `stopped: false` is running. */
export function parseCiFence(json: unknown): CiFence {
  const meta = record(record(json)?.meta);
  if (meta?.stopped === false) return { kind: 'running' };
  if (meta?.stopped === true)
    return {
      kind: 'stopped',
      reason: typeof meta.stopReason === 'string' ? meta.stopReason : null,
    };
  return { kind: 'unavailable', code: 'STATUS_MALFORMED' };
}

export function pinGates(summary: CandidateSummary): PinGate[] {
  const ci: PinGateState =
    summary.verdict === 'green'
      ? 'pass'
      : summary.verdict === 'red'
        ? 'block'
        : 'pending';
  const artifact: PinGateState =
    summary.artifact.state === 'main-push'
      ? 'pass'
      : summary.artifact.state === 'candidate-only'
        ? 'block'
        : 'pending';
  return [
    { id: 'required_ci', state: ci },
    { id: 'cron_artifact', state: artifact },
  ];
}

export function candidateCommands(sha: string) {
  if (!SHA.test(sha)) throw new Error('Invalid candidate SHA');
  const base = `gh workflow run release-candidate.yaml -R ${RELEASE_CANDIDATE_REPO} -f sha=${sha}`;
  return { nominate: base, status: `${base} -f mode=status` };
}

/**
 * Controls for an authorized operator. Promotion is never offered as a
 * command: `bun git-sync` has no pinned-SHA input, so promoting from the
 * panel would promote whatever main holds instead of this exact pin.
 */
export function pinControls(summary: CandidateSummary): PinControl[] {
  const commands = candidateCommands(summary.sha);
  const [ci, artifact] = pinGates(summary);
  const promote: PinControl =
    ci?.state !== 'pass'
      ? { id: 'promote', kind: 'blocked', reason: 'required_ci' }
      : artifact?.state !== 'pass'
        ? { id: 'promote', kind: 'blocked', reason: 'cron_artifact' }
        : { id: 'promote', kind: 'missing_contract', contract: 'git_sync_pin' };
  return [
    { id: 'nominate', kind: 'command', command: commands.nominate },
    { id: 'status_pass', kind: 'command', command: commands.status },
    promote,
    {
      id: 'panel_dispatch',
      kind: 'missing_contract',
      contract: 'admin_dispatch',
    },
    {
      id: 'pin_record',
      kind: 'missing_contract',
      contract: 'coordinator_pins',
    },
  ];
}

export function buildPinBundle(
  summary: CandidateSummary,
  registration: PinRegistration,
  operator: boolean
): ReleasePinBundle {
  return {
    sha: summary.sha,
    ref: `${RELEASE_CANDIDATE_PREFIX}${summary.sha}`,
    summary,
    gates: pinGates(summary),
    registration,
    // Controls exist only after the server confirmed the operator permission.
    controls: operator ? pinControls(summary) : null,
  };
}
