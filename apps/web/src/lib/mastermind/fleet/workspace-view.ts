import type {
  WorkspaceFleet,
  WorkspaceFleetAsk,
  WorkspaceFleetReceipt,
} from '@tuturuuu/internal-api/workspace-fleet';
import type {
  FleetAnswerRecord,
  FleetDecision,
  FleetLane,
  FleetMachine,
  FleetRelease,
} from './contract';
import type { StoredFleetState } from './store';

/** Sign-in, design review and secret requests are answered elsewhere. */
export const isPlainAsk = ({ kind }: Pick<FleetDecision, 'kind'>) =>
  kind === 'ask';

const machine = (from: FleetMachine) => ({
  id: from.id,
  label: from.label,
  status: from.status,
  lastSeenAt: from.lastSeenAt,
  laneCoverage: from.laneCoverage,
});

const lane = (from: FleetLane) => ({
  id: from.id,
  title: from.title,
  project: from.project,
  machineId: from.machineId,
  state: from.state,
  resolution: from.resolution,
  parentId: from.parentId,
  startedAt: from.startedAt,
  updatedAt: from.updatedAt,
});

const ask = (from: FleetDecision): WorkspaceFleetAsk => ({
  id: from.id,
  title: from.title,
  urgency: from.urgency,
  laneId: from.laneId,
  createdAt: from.createdAt,
  deadlineAt: from.deadlineAt,
  flags: {
    hasDetails: Boolean(from.body || from.why || from.defaultOutcome),
    hasOptions: from.options.length > 0,
  },
});

function receipt(from: FleetAnswerRecord): WorkspaceFleetReceipt | null {
  const { action } = from;
  if (action !== 'approve' && action !== 'hold' && action !== 'reply')
    return null;
  return {
    action,
    revision: from.revision,
    answeredAt: from.answeredAt,
    pickedUp: from.pickedUpRevision >= from.revision,
  };
}

const release = ({
  main,
  production,
  migrations,
  incidents,
}: FleetRelease) => ({
  main: {
    state: main.state,
    reason: main.reason,
    queued: main.queued,
    headSha: main.headSha,
  },
  production: production && {
    state: production.state,
    sha: production.sha,
    deployedAt: production.deployedAt,
  },
  migrations: migrations && {
    pending: migrations.pending,
    state: migrations.state,
  },
  incidents: incidents.map(({ id, title, severity, openedAt }) => ({
    id,
    title,
    severity,
    openedAt,
  })),
});

/** Names every field it gives out, so nothing else of the snapshot leaves. */
export function workspaceFleetView(
  workspaceId: string,
  { state, receivedAt }: Pick<StoredFleetState, 'receivedAt' | 'state'>,
  answers: Record<string, FleetAnswerRecord>
): WorkspaceFleet {
  const asks = state.decisions.filter(isPlainAsk).map(ask);
  const { orchestrator, counts } = state;
  return {
    version: 1,
    workspaceId,
    generatedAt: state.generatedAt,
    receivedAt,
    orchestrator: {
      label: orchestrator.label,
      state: orchestrator.state,
      lastActiveAt: orchestrator.lastActiveAt,
    },
    counts: {
      running: counts.running,
      waiting: counts.waiting,
      queued: counts.queued,
      idle: counts.idle,
      failed: counts.failed,
    },
    machines: state.machines.map(machine),
    lanes: state.lanes.map(lane),
    asks,
    receipts: Object.fromEntries(
      asks.flatMap(({ id }) => {
        const given = answers[id] && receipt(answers[id]);
        return given ? [[id, given] as const] : [];
      })
    ),
    release: state.release && release(state.release),
  };
}
