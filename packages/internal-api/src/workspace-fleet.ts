import {
  encodePathSegment,
  getInternalApiClient,
  type InternalApiClientOptions,
} from './client';

/**
 * The fleet as its owner sees it inside their own personal workspace. Every
 * field is picked by name, so a new field of the stored snapshot stays out
 * until it is added here. See
 * apps/docs/platform/features/mobile-mastermind.mdx#workspace-fleet-read.
 */
export interface WorkspaceFleet {
  version: 1;
  /** The verified personal workspace, for the client to compare. */
  workspaceId: string;
  /** When the snapshot was made, and when the website received it. */
  generatedAt: string;
  receivedAt: string;
  orchestrator: {
    label: string;
    state: 'running' | 'waiting' | 'idle' | 'offline';
    lastActiveAt?: string;
  };
  counts: {
    running: number;
    waiting: number;
    queued: number;
    idle: number;
    failed: number;
  };
  machines: WorkspaceFleetMachine[];
  lanes: WorkspaceFleetLane[];
  asks: WorkspaceFleetAsk[];
  /** The latest answer to an ask in this list, by ask ID. */
  receipts: Record<string, WorkspaceFleetReceipt>;
  release?: WorkspaceFleetRelease;
}

export interface WorkspaceFleetMachine {
  id: string;
  label: string;
  status: 'online' | 'stale' | 'offline';
  lastSeenAt?: string;
  laneCoverage?: 'complete' | 'partial' | 'unavailable';
}

export interface WorkspaceFleetLane {
  id: string;
  title: string;
  project?: string;
  machineId: string;
  state: 'running' | 'waiting' | 'queued' | 'idle' | 'failed';
  resolution?: 'recovered' | 'quotaRecovered' | 'cancelled';
  parentId?: string;
  startedAt?: string;
  updatedAt: string;
}

/** An ordinary question. Its text and choices are shown in Mastermind only. */
export interface WorkspaceFleetAsk {
  id: string;
  title: string;
  urgency: 'urgent' | 'high' | 'normal' | 'fyi';
  laneId?: string;
  createdAt: string;
  deadlineAt?: string;
  flags: { hasDetails: boolean; hasOptions: boolean };
}

export interface WorkspaceFleetReceipt {
  action: 'approve' | 'hold' | 'reply';
  revision: number;
  answeredAt: string;
  pickedUp: boolean;
}

export interface WorkspaceFleetRelease {
  main: {
    state: 'open' | 'frozen';
    reason?: string;
    queued?: number;
    headSha?: string;
  };
  production?: {
    state: 'healthy' | 'degraded' | 'down' | 'unknown';
    sha?: string;
    deployedAt?: string;
  };
  migrations?: {
    pending: number;
    state: 'idle' | 'staging' | 'gated' | 'applying' | 'failed';
  };
  incidents: {
    id: string;
    title: string;
    severity: 'critical' | 'high' | 'medium' | 'low';
    openedAt: string;
  }[];
}

/** Only the owner of the fleet and of this personal workspace gets an answer. */
export function getWorkspaceFleet(
  workspaceId: string,
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<WorkspaceFleet>(
    `/api/v1/workspaces/${encodePathSegment(workspaceId)}/mastermind/fleet`,
    { cache: 'no-store' }
  );
}
