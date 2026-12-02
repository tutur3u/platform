/**
 * The EduFest event-day failure catalog. Each scenario has one runbook in the
 * `tuturuuu-edufest-oncall` skill (`runbooks/<id>.md`) and one game-day drill.
 */
export const SCENARIO_IDS = [
  'worker-error-spike',
  'worker-latency',
  'bad-deploy',
  'shard-dead',
  'shard-saturated',
  'mass-disconnect',
  'vote-tally-stuck',
  'vote-rate-anomaly',
  'flood',
  'movement-anomaly',
  'transcribe-quota',
  'screen-drop',
  'admin-down',
  'sentinel-blind',
  'alert-channel-down',
] as const;
export type ScenarioId = (typeof SCENARIO_IDS)[number];

export const SERVICES = [
  'worker',
  'hall',
  'voting',
  'ingress',
  'transcribe',
  'screen',
  'admin',
  'sentinel',
] as const;
export type Service = (typeof SERVICES)[number];

export const ACTION_KINDS = [
  'shard.restart',
  'ratelimit.tighten',
  'killswitch.flip',
  'worker.rollback',
] as const;
export type ActionKind = (typeof ACTION_KINDS)[number];

export interface ScenarioSpec {
  id: ScenarioId;
  service: Service;
  title: string;
  /**
   * The automatic action, or null when only Mira (via the runbook) fixes it.
   * Voting state is never changed automatically: tallies need a human.
   */
  action: ActionKind | null;
  /** Hall feature turned off by `killswitch.flip`. */
  feature?: string;
}

export const SCENARIOS: Record<ScenarioId, ScenarioSpec> = {
  'worker-error-spike': {
    id: 'worker-error-spike',
    service: 'worker',
    title: 'Hall Worker 5xx error spike',
    action: null,
  },
  'worker-latency': {
    id: 'worker-latency',
    service: 'worker',
    title: 'Hall Worker latency regression',
    action: null,
  },
  'bad-deploy': {
    id: 'bad-deploy',
    service: 'worker',
    title: 'Errors right after a Worker version change',
    action: 'worker.rollback',
  },
  'shard-dead': {
    id: 'shard-dead',
    service: 'hall',
    title: 'Hall shard stopped heartbeating',
    action: 'shard.restart',
  },
  'shard-saturated': {
    id: 'shard-saturated',
    service: 'hall',
    title: 'Hall shard near capacity',
    // Room consolidation is a Hall setting, not a per-shard action.
    action: null,
  },
  'mass-disconnect': {
    id: 'mass-disconnect',
    service: 'hall',
    title: 'Hall connections dropped sharply',
    action: null,
  },
  'vote-tally-stuck': {
    id: 'vote-tally-stuck',
    service: 'voting',
    title: 'Ballots accepted but the tally is not moving',
    action: null,
  },
  'vote-rate-anomaly': {
    id: 'vote-rate-anomaly',
    service: 'voting',
    title: 'Vote rate far above baseline or one QR network dominating',
    action: null,
  },
  flood: {
    id: 'flood',
    service: 'ingress',
    title: 'Request or join flood',
    action: 'ratelimit.tighten',
  },
  'movement-anomaly': {
    id: 'movement-anomaly',
    service: 'hall',
    title: 'Abnormal teleport or movement rate',
    action: null,
  },
  'transcribe-quota': {
    id: 'transcribe-quota',
    service: 'transcribe',
    title: 'Transcribe quota burning too fast',
    // Transcribe is not a Hall service, so the Hall has no switch for it.
    action: null,
  },
  'screen-drop': {
    id: 'screen-drop',
    service: 'screen',
    title: 'Screen clients dropping',
    action: null,
  },
  'admin-down': {
    id: 'admin-down',
    service: 'admin',
    title: 'Organiser admin unavailable',
    action: null,
  },
  'sentinel-blind': {
    id: 'sentinel-blind',
    service: 'sentinel',
    title: 'Sentinel cannot read hall health',
    action: null,
  },
  'alert-channel-down': {
    id: 'alert-channel-down',
    service: 'sentinel',
    title: 'An alert channel is failing',
    action: null,
  },
};

export function runbookPath(id: ScenarioId): string {
  return `plugins/tuturuuu/skills/tuturuuu-edufest-oncall/runbooks/${id}.md`;
}
