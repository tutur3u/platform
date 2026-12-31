import { basename } from 'node:path';
import {
  idleFor,
  idleWarningMs,
  ownerCpu,
  processCpuTable,
  readActivity,
} from './resources-activity';
import type { AdmissionIssue, StaleSlot } from './resources-admission-fence';
import type { budgetStatus } from './resources-budget';
import { localTime } from './resources-disk-bands';
import {
  defaultPriorityAging,
  effectiveTicketPriority,
  type ResolvedPriorityAging,
  type ResourcePriority,
  ticketPriority,
} from './resources-priority';
import type { ResourceOwner } from './resources-slots';

export function formatDuration(seconds: number) {
  const total = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  if (hours) return `${hours}h${String(minutes).padStart(2, '0')}m`;
  if (minutes) return `${minutes}m${String(total % 60).padStart(2, '0')}s`;
  return `${total}s`;
}

const since = (value: string | undefined, now: number) => {
  const time = value ? Date.parse(value) : Number.NaN;
  return Number.isFinite(time) ? Math.max(0, (now - time) / 1000) : 0;
};

// Read-only diagnostics: idle owners are reported, never signalled.
export async function resourceStatusDetails(
  state: {
    owners: ResourceOwner[];
    ownerSlots: string[];
    staleSlots?: StaleSlot[];
    admissionIssue?: AdmissionIssue | null;
    waiting: (ResourceOwner & { effectivePriority?: ResourcePriority })[];
  },
  now = Date.now(),
  cpuTable?: Awaited<ReturnType<typeof processCpuTable>>,
  aging: ResolvedPriorityAging = defaultPriorityAging
) {
  const table = cpuTable ?? (await processCpuTable());
  const ownerDetails = await Promise.all(
    state.owners.map(async (owner, index) => {
      const slot = state.ownerSlots[index];
      const activity = slot ? await readActivity(slot, owner.token) : undefined;
      const cpu =
        table && owner.childPid !== undefined
          ? ownerCpu(owner, table)
          : undefined;
      return {
        pid: owner.pid,
        childPid: owner.childPid ?? null,
        tool: owner.tool,
        command: owner.command ?? owner.tool,
        cwd: owner.cwd,
        priority: ticketPriority(owner),
        startedAt: owner.startedAt ?? null,
        elapsedSeconds: Math.round(
          since(owner.startedAt ?? owner.queuedAt, now)
        ),
        cpuPercent: cpu ? Math.round(cpu.percent * 10) / 10 : null,
        cpuSeconds: cpu ? Math.round(cpu.seconds * 10) / 10 : null,
        idleSeconds: cpu
          ? Math.round(idleFor(owner, activity, cpu, now) / 1000)
          : null,
      };
    })
  );
  const staleWarnings = (state.staleSlots ?? []).map((entry) =>
    entry.kind === 'dead-owner'
      ? `Dead owner in slot ${basename(entry.slot)} (PID ${entry.pid}${entry.childPid ? `/${entry.childPid}` : ''}, ${entry.tool ?? 'unknown'}): slot is counted as occupied until reclaimed. Run \`ttr resources reclaim --apply\` to inspect and clear dead slots.`
      : `Uninitialized slot ${basename(entry.slot)} exceeded initialization grace and is counted as occupied until reclaimed. Run \`ttr resources reclaim --apply\` or admit a new job.`
  );
  const warnings = [
    ...ownerDetails
      .filter((owner) => (owner.idleSeconds ?? 0) * 1000 > idleWarningMs)
      .map(
        (owner) =>
          `Owner PID ${owner.pid} (${owner.tool}) has been idle at 0% CPU for ${formatDuration(owner.idleSeconds ?? 0)} (> ${idleWarningMs / 60_000}m). Inspect it; it may be waiting on input or deadlocked. ttr resources never kills owners automatically.`
      ),
    ...staleWarnings,
    ...(state.admissionIssue ? [state.admissionIssue.message] : []),
  ];
  const waitingDetails = state.waiting.map((ticket) => {
    const priority = ticketPriority(ticket);
    const effectivePriority =
      ticket.effectivePriority ?? effectiveTicketPriority(ticket, now, aging);
    return {
      pid: ticket.pid,
      tool: ticket.tool,
      command: ticket.command ?? ticket.tool,
      cwd: ticket.cwd,
      priority,
      effectivePriority,
      waitedSeconds: Math.round(since(ticket.queuedAt, now)),
      ...(ticket.diskWait ? { diskWait: ticket.diskWait } : {}),
    };
  });
  return { ownerDetails, waitingDetails, warnings };
}

const round = (value: number) => Math.round(value * 10) / 10;
export function renderResourceStatus(result: {
  disk?: {
    floorGiB: number | null;
    availableGiB?: number | null;
    physicalFloorGiB?: number;
    admit: boolean;
    freeGiB?: number;
    reason?: string;
    zone?: string;
  };
  enabled: boolean;
  machine: { memoryGiB: number; cpus: number };
  limits: { turboConcurrency: number; vitestWorkers: number };
  laneCount: number;
  maxLanes: number;
  effectiveLanes: number;
  occupied: number;
  staleSlots?: StaleSlot[];
  burst: { eligible: boolean; reason: string };
  ownerDetails: Awaited<
    ReturnType<typeof resourceStatusDetails>
  >['ownerDetails'];
  waitingDetails: Awaited<
    ReturnType<typeof resourceStatusDetails>
  >['waitingDetails'];
  warnings: string[];
  budget?: ReturnType<typeof budgetStatus>;
}) {
  const lines = [
    `${result.enabled ? 'Enabled' : 'Not enabled'}: ${result.machine.memoryGiB} GiB RAM, ${result.machine.cpus} CPUs`,
    `Limits: ${result.laneCount} base lane(s), max ${result.maxLanes} (host allows ${result.effectiveLanes}), burst ${result.burst.eligible ? 'eligible' : result.burst.reason}, Turbo ${result.limits.turboConcurrency}, Vitest ${result.limits.vitestWorkers}`,
  ];
  if (result.disk)
    lines.push(
      result.disk.zone
        ? `Disk: ${result.disk.reason}`
        : `Disk: floor ${result.disk.floorGiB === null ? 'invalid' : `${result.disk.floorGiB} GiB`}; ${result.disk.admit ? `${result.disk.freeGiB?.toFixed(1) ?? 'unknown'} GiB free, admitted` : (result.disk.reason ?? 'unavailable')}`
    );
  if (result.disk?.availableGiB !== undefined)
    lines.push(
      `macOS: ${result.disk.freeGiB?.toFixed(1)} GiB physically free (need ${result.disk.physicalFloorGiB} GiB), ${result.disk.availableGiB === null ? 'available capacity unknown, using physical space' : result.disk.availableGiB.toFixed(1) + ' GiB available for important usage'}`
    );
  if (result.budget) {
    const { ceiling, used } = result.budget;
    lines.push(
      `Budget: ${used.lanes}/${ceiling.lanes} lanes, ${used.tokens}/${ceiling.tokens} tokens, ${round(used.memoryGiB)}/${ceiling.memoryGiB} GiB; borrowing ${result.budget.borrow ? 'on' : 'off'}`
    );
    for (const project of result.budget.projects)
      lines.push(
        `  ${project.id}: ${project.used.lanes}/${project.share.lanes} lanes, ${project.used.tokens}/${project.share.tokens} tokens, ${round(project.used.memoryGiB)}/${project.share.memoryGiB} GiB${project.borrowing.lanes || project.borrowing.tokens || project.borrowing.memoryGiB ? ` (borrowing ${project.borrowing.lanes} lanes, ${project.borrowing.tokens} tokens, ${round(project.borrowing.memoryGiB)} GiB)` : ''}, ${project.waiting} waiting`
      );
  }
  if (result.ownerDetails.length) {
    lines.push(`Running (${result.ownerDetails.length}):`);
    for (const owner of result.ownerDetails)
      lines.push(
        `  PID ${owner.pid}${owner.childPid ? `/${owner.childPid}` : ''} ${formatDuration(owner.elapsedSeconds)} CPU ${owner.cpuPercent === null ? 'n/a' : `${owner.cpuPercent}%`}${owner.idleSeconds ? ` idle ${formatDuration(owner.idleSeconds)}` : ''}: ${owner.command} (${owner.cwd})`
      );
  } else
    lines.push(
      `Running: ${result.staleSlots?.length ? `none (${result.staleSlots.length} stale slot(s) occupied; run \`ttr resources reclaim --apply\`)` : result.occupied ? 'initializing or awaiting stale-owner inspection' : 'none'}`
    );
  if (result.staleSlots?.length) {
    lines.push(`Stale slots (${result.staleSlots.length}):`);
    for (const entry of result.staleSlots)
      lines.push(
        entry.kind === 'dead-owner'
          ? `  slot ${basename(entry.slot)} (dead owner PID ${entry.pid}${entry.childPid ? `/${entry.childPid}` : ''}): ${entry.command ?? entry.tool ?? 'unknown'} (${entry.cwd ?? 'unknown'})`
          : `  slot ${basename(entry.slot)} (stale initializing directory)`
      );
  }
  lines.push(`Waiting: ${result.waitingDetails.length}`);
  for (const ticket of result.waitingDetails) {
    const priority =
      ticket.effectivePriority !== ticket.priority
        ? `[${ticket.priority}->${ticket.effectivePriority}]`
        : `[${ticket.priority}]`;
    lines.push(
      `  PID ${ticket.pid} ${priority} waited ${formatDuration(ticket.waitedSeconds)}: ${ticket.command} (${ticket.cwd})`
    );
    if (ticket.diskWait)
      lines.push(
        `    waiting for disk space: ${ticket.diskWait.reason}; gives up at ${localTime(ticket.diskWait.until)}. Cancel with kill ${ticket.pid}`
      );
  }
  for (const warning of result.warnings) lines.push(`WARNING: ${warning}`);
  return `${lines.join('\n')}\n`;
}
