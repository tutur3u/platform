import type { OpsTone } from '@tuturuuu/ui/custom/ops';
import type { MigrationRun, ProjectStatus, RunVerdict } from './aggregate';

/** Message keys under `production-status.state`. */
export type StateKey =
  | 'current'
  | 'on_pin'
  | 'behind'
  | 'ahead_of_pin'
  | 'held'
  | 'live'
  | 'unreachable'
  | 'auth_required'
  | 'missing'
  | 'no_identity'
  | 'compare_unavailable';

export interface ProjectChip {
  key: StateKey;
  tone: OpsTone;
}

/** A platform build this many days behind main reads as critical. */
export const CRITICAL_DAYS_BEHIND = 3;

export function daysTone(days: number | null): OpsTone {
  if (days === null) return 'unknown';
  if (days >= CRITICAL_DAYS_BEHIND) return 'critical';
  if (days >= 1) return 'warning';
  return 'positive';
}

/**
 * The status chip for one project. External products never read as failing:
 * anything short of a readable build is unknown for them.
 */
export function projectChip(project: ProjectStatus): ProjectChip {
  const { drift, probe } = project;
  const external = project.group === 'external';
  if (probe.state !== 'live') {
    if (probe.state === 'unreachable')
      return { key: 'unreachable', tone: external ? 'unknown' : 'warning' };
    return { key: probe.state, tone: 'unknown' };
  }
  switch (drift.kind) {
    case 'not_compared':
      return { key: 'live', tone: 'info' };
    case 'current':
      return { key: 'current', tone: 'positive' };
    case 'on_pin':
      return { key: 'on_pin', tone: 'positive' };
    case 'unknown':
      return { key: 'compare_unavailable', tone: 'unknown' };
    case 'behind':
      if (project.held) return { key: 'held', tone: 'neutral' };
      if (drift.pin === 'newer') return { key: 'ahead_of_pin', tone: 'info' };
      return {
        key: 'behind',
        tone: daysTone(drift.days) === 'critical' ? 'critical' : 'warning',
      };
    default: {
      const exhaustive: never = drift;
      return exhaustive;
    }
  }
}

const severity = (project: ProjectStatus) => {
  const { drift, probe } = project;
  if (drift.kind === 'behind' && !project.held) return 1000 + (drift.days ?? 0);
  if (probe.state === 'unreachable') return 500;
  if (drift.kind === 'behind') return 100;
  if (probe.state !== 'live') return 50;
  return 0;
};

/** Worst first (most days behind), then by name. */
export function sortBySeverity(projects: readonly ProjectStatus[]) {
  return [...projects].sort(
    (a, b) => severity(b) - severity(a) || a.name.localeCompare(b.name)
  );
}

export function verdictTone(verdict: RunVerdict | null): OpsTone {
  switch (verdict) {
    case 'green':
      return 'positive';
    case 'red':
      return 'critical';
    case 'pending':
      return 'info';
    default:
      return 'unknown';
  }
}

export function migrationTone(run: MigrationRun | null): OpsTone {
  switch (run) {
    case 'succeeded':
      return 'positive';
    case 'failed':
      return 'critical';
    case 'pending':
      return 'info';
    case 'not_run':
      return 'neutral';
    default:
      return 'unknown';
  }
}

export const shortSha = (sha: string) => sha.slice(0, 7);
export const commitUrl = (sha: string) =>
  `https://github.com/tutur3u/platform/commit/${sha}`;
export const compareUrl = (base: string, head: string) =>
  `https://github.com/tutur3u/platform/compare/${base}...${head}`;
