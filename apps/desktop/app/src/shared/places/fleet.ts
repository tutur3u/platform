/** Read-only display rows. IDs are local to one answer and never identify a thread. */
export type ThreadState = 'running' | 'waiting' | 'queued' | 'idle' | 'failed';

export type FleetRows = {
  fleetSummary: Record<ThreadState, number> & {
    generatedAt: number;
    receivedAt: number;
    checkedAt: number;
    name: string;
    state: 'running' | 'waiting' | 'idle' | 'offline';
  };
  fleetMachine: {
    name: string;
    state: 'online' | 'offline' | 'stale';
    coverage: 'complete' | 'partial' | 'unavailable' | null;
    seen: number | null;
  };
  fleetThread: {
    title: string;
    project: string | null;
    machine: string | null;
    state: ThreadState;
    resolution: 'recovered' | 'quotaRecovered' | 'cancelled' | null;
    updated: number;
  };
  fleetQuestion: {
    title: string;
    thread: string | null;
    urgency: 'urgent' | 'high' | 'normal' | 'fyi';
    created: number;
    deadline: number | null;
    action: 'approve' | 'hold' | 'reply' | null;
    revision: number | null;
    answered: number | null;
    pickedUp: boolean | null;
  };
  fleetRelease: {
    main: 'open' | 'frozen';
    queued: number | null;
    head: string | null;
    production: 'healthy' | 'degraded' | 'down' | 'unknown' | null;
    deployed: string | null;
    migrations: 'idle' | 'staging' | 'gated' | 'applying' | 'failed' | null;
    pending: number | null;
  };
  fleetIncident: {
    title: string;
    severity: 'low' | 'medium' | 'high' | 'critical';
    opened: number;
  };
  fleetUnavailable: { reason: 'access' | 'absent' };
};

export type FleetEntry<K extends keyof FleetRows = keyof FleetRows> = {
  [Name in K]: { kind: Name; fields: FleetRows[Name]; id: string };
}[K];
