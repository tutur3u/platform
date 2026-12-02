import type { Finding, Severity } from './detector';
import { SCENARIOS, type ScenarioId, type Service } from './scenarios';

/**
 * Hysteresis turns per-tick findings into incidents, so one noisy read never
 * pages and a signal hovering at its threshold alerts once: an incident fires
 * after `fireAfter` breaching reads and resolves only after `resolveAfter`
 * clean reads in a row. A breach while resolving keeps the same incident.
 */
export interface Incident {
  key: string;
  scenario: ScenarioId;
  subject: string;
  state: 'pending' | 'firing';
  severity: Severity;
  /** Highest severity announced for this incident. */
  announced: Severity | null;
  openedAt: number;
  firedAt: number | null;
  breachTicks: number;
  cleanTicks: number;
  value: number;
  threshold: number;
}

export interface IncidentPolicy {
  fireAfterWarn: number;
  fireAfterCritical: number;
  resolveAfter: number;
  /** Bound on tracked incidents; extra pending ones are dropped. */
  maxIncidents: number;
}

export const DEFAULT_INCIDENT_POLICY: IncidentPolicy = {
  fireAfterWarn: 2,
  fireAfterCritical: 1,
  resolveAfter: 3,
  maxIncidents: 200,
};

export type IncidentEvent =
  | { kind: 'fire'; incident: Incident }
  | { kind: 'escalate'; incident: Incident }
  | { kind: 'resolve'; incident: Incident; at: number };

export function incidentKey(scenario: ScenarioId, subject: string) {
  return `${scenario}:${subject}`;
}

const RANK: Record<Severity, number> = { warn: 1, critical: 2 };

export function updateIncidents(
  current: Readonly<Record<string, Incident>>,
  findings: readonly Finding[],
  observed: ReadonlySet<Service> | ((incident: Incident) => boolean),
  now: number,
  policy: IncidentPolicy = DEFAULT_INCIDENT_POLICY
): { incidents: Record<string, Incident>; events: IncidentEvent[] } {
  const incidents: Record<string, Incident> = {};
  const events: IncidentEvent[] = [];
  const seen = new Set<string>();

  for (const finding of findings) {
    const key = incidentKey(finding.scenario, finding.subject);
    if (seen.has(key)) continue;
    seen.add(key);
    const previous = current[key];
    if (!previous && Object.keys(incidents).length >= policy.maxIncidents)
      continue;
    const incident: Incident = previous
      ? {
          ...previous,
          severity: finding.severity,
          breachTicks: previous.breachTicks + 1,
          cleanTicks: 0,
          value: finding.value,
          threshold: finding.threshold,
        }
      : {
          key,
          scenario: finding.scenario,
          subject: finding.subject,
          state: 'pending',
          severity: finding.severity,
          announced: null,
          openedAt: now,
          firedAt: null,
          breachTicks: 1,
          cleanTicks: 0,
          value: finding.value,
          threshold: finding.threshold,
        };
    const needed =
      incident.severity === 'critical'
        ? policy.fireAfterCritical
        : policy.fireAfterWarn;
    if (incident.state === 'pending' && incident.breachTicks >= needed) {
      incident.state = 'firing';
      incident.firedAt = now;
      incident.announced = incident.severity;
      events.push({ kind: 'fire', incident: { ...incident } });
    } else if (
      incident.state === 'firing' &&
      incident.announced !== null &&
      RANK[incident.severity] > RANK[incident.announced]
    ) {
      incident.announced = incident.severity;
      events.push({ kind: 'escalate', incident: { ...incident } });
    }
    incidents[key] = incident;
  }

  for (const [key, previous] of Object.entries(current)) {
    if (seen.has(key)) continue;
    // Unobserved services keep their incidents untouched: no read, no verdict.
    if (
      !(typeof observed === 'function'
        ? observed(previous)
        : observed.has(SCENARIOS[previous.scenario].service))
    ) {
      incidents[key] = { ...previous, breachTicks: 0, cleanTicks: 0 };
      continue;
    }
    if (previous.state === 'pending') continue;
    const cleanTicks = previous.cleanTicks + 1;
    if (cleanTicks >= policy.resolveAfter) {
      events.push({
        kind: 'resolve',
        incident: { ...previous, cleanTicks },
        at: now,
      });
      continue;
    }
    incidents[key] = { ...previous, cleanTicks, breachTicks: 0 };
  }

  return { incidents, events };
}

export function firing(
  incidents: Readonly<Record<string, Incident>>
): Incident[] {
  return Object.values(incidents).filter(
    (incident) => incident.state === 'firing'
  );
}
