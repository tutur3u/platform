import { z } from 'zod';

export const resourcePriorities = [
  'release-train',
  'urgent',
  'normal',
  'background',
] as const;

export const envResourcePriorities = [
  'urgent',
  'normal',
  'background',
] as const;

export type ResourcePriority = (typeof resourcePriorities)[number];

export const defaultResourcePriority: ResourcePriority = 'normal';

export function isResourcePriority(value: unknown): value is ResourcePriority {
  return (
    typeof value === 'string' &&
    (resourcePriorities as readonly string[]).includes(value)
  );
}

export const maxPriorityAgingMinutes = 10_080;

export const priorityAgingSchema = z.object({
  backgroundToNormalMinutes: z
    .number()
    .finite()
    .positive()
    .max(maxPriorityAgingMinutes)
    .optional(),
  normalToUrgentMinutes: z
    .number()
    .finite()
    .positive()
    .max(maxPriorityAgingMinutes)
    .optional(),
});

export type ResourcePriorityAgingConfig = z.infer<typeof priorityAgingSchema>;

export interface ResolvedPriorityAging {
  backgroundToNormalMinutes: number;
  normalToUrgentMinutes: number;
}

export const defaultPriorityAging: ResolvedPriorityAging = {
  backgroundToNormalMinutes: 30,
  normalToUrgentMinutes: 60,
};

const priorityRank: Record<ResourcePriority, number> = {
  'release-train': 0,
  urgent: 1,
  normal: 2,
  background: 3,
};

export function priorityRankOf(priority: ResourcePriority) {
  return priorityRank[priority];
}

export function parseResourcePriority(
  value: string,
  source = '--priority'
): ResourcePriority {
  if (isResourcePriority(value)) return value;
  throw new Error(
    `${source} must be one of: ${resourcePriorities.join(', ')}.`
  );
}

// Explicit --priority accepts all classes, including release-train. The
// ambient TTR_RESOURCES_PRIORITY default allows only urgent, normal, and
// background so inherited shell environments cannot silently jump urgent work.
export function resolveTicketPriority(
  flagValue: string | undefined,
  env: NodeJS.ProcessEnv = process.env
): ResourcePriority {
  if (flagValue !== undefined)
    return parseResourcePriority(flagValue, '--priority');
  const fromEnv = env.TTR_RESOURCES_PRIORITY;
  if (fromEnv !== undefined && fromEnv !== '') {
    if (fromEnv === 'release-train')
      throw new Error(
        'TTR_RESOURCES_PRIORITY cannot set release-train; pass --priority release-train explicitly to ttr resources run.'
      );
    if ((envResourcePriorities as readonly string[]).includes(fromEnv))
      return fromEnv as ResourcePriority;
    throw new Error(
      `TTR_RESOURCES_PRIORITY must be one of: ${envResourcePriorities.join(', ')} (pass --priority release-train explicitly).`
    );
  }
  return defaultResourcePriority;
}

// Stored tickets remain forward-compatible: legacy tickets without a priority
// field and tickets carrying an unrecognized priority string fall back to
// normal rather than failing queue admission.
export function ticketPriority(owner: { priority?: string }): ResourcePriority {
  return isResourcePriority(owner.priority)
    ? owner.priority
    : defaultResourcePriority;
}

// Aging thresholds come solely from the shared config.json (and defaults) so
// every waiting broker computes the exact same queue head without disagreement.
export function resolvePriorityAging(config?: {
  priorityAging?: ResourcePriorityAgingConfig;
}): ResolvedPriorityAging {
  return {
    backgroundToNormalMinutes:
      config?.priorityAging?.backgroundToNormalMinutes ??
      defaultPriorityAging.backgroundToNormalMinutes,
    normalToUrgentMinutes:
      config?.priorityAging?.normalToUrgentMinutes ??
      defaultPriorityAging.normalToUrgentMinutes,
  };
}

// Bounded aging prevents lower-priority starvation without promoting above
// urgent: background -> normal after backgroundToNormalMinutes (default 30),
// normal -> urgent after normalToUrgentMinutes (default 60), and background ->
// urgent after their sum (default 90). release-train stays reserved for
// explicitly tagged release-train work.
export function effectiveTicketPriority(
  owner: { priority?: string; queuedAt: string },
  now = Date.now(),
  aging: ResolvedPriorityAging = defaultPriorityAging
): ResourcePriority {
  const declared = ticketPriority(owner);
  if (declared === 'release-train' || declared === 'urgent') return declared;
  const queuedMs = Date.parse(owner.queuedAt);
  if (!Number.isFinite(queuedMs)) return declared;
  const waitMinutes = Math.max(0, (now - queuedMs) / 60_000);
  if (declared === 'normal')
    return waitMinutes >= aging.normalToUrgentMinutes ? 'urgent' : 'normal';
  if (
    waitMinutes >=
    aging.backgroundToNormalMinutes + aging.normalToUrgentMinutes
  )
    return 'urgent';
  if (waitMinutes >= aging.backgroundToNormalMinutes) return 'normal';
  return 'background';
}

// Strict total order for FIFO age tie-breaking: finite queuedAt timestamps
// always precede non-finite timestamps, then fall back to code-unit path order.
export function compareTicketAge(
  a: { queuedAt: string; path: string },
  b: { queuedAt: string; path: string }
) {
  const timeA = Date.parse(a.queuedAt);
  const timeB = Date.parse(b.queuedAt);
  const finiteA = Number.isFinite(timeA);
  const finiteB = Number.isFinite(timeB);
  if (finiteA !== finiteB) return finiteA ? -1 : 1;
  if (finiteA && finiteB && timeA !== timeB) return timeA - timeB;
  return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
}

export interface PriorityTicketEntry {
  path: string;
  owner: {
    priority?: string;
    queuedAt: string;
  };
}

export function comparePriorityTickets<T extends PriorityTicketEntry>(
  a: T,
  b: T,
  now = Date.now(),
  aging: ResolvedPriorityAging = defaultPriorityAging
) {
  const rankDiff =
    priorityRank[effectiveTicketPriority(a.owner, now, aging)] -
    priorityRank[effectiveTicketPriority(b.owner, now, aging)];
  if (rankDiff !== 0) return rankDiff;
  return compareTicketAge(
    { queuedAt: a.owner.queuedAt, path: a.path },
    { queuedAt: b.owner.queuedAt, path: b.path }
  );
}

export function sortTicketsByPriority<T extends PriorityTicketEntry>(
  entries: readonly T[],
  now = Date.now(),
  aging: ResolvedPriorityAging = defaultPriorityAging
) {
  return [...entries].sort((a, b) => comparePriorityTickets(a, b, now, aging));
}
