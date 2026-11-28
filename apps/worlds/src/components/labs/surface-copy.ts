import {
  getWorldsMessages,
  type WorldsLocale,
  type WorldsMessages,
} from '../../i18n/messages.ts';

export type SurfaceLocale = WorldsLocale;

/** Labs surface strings; `messages/{en,vi}.json` (`labs.surface`) owns them. */
export type LabsCopy = WorldsMessages['labs']['surface'];

export const labsCopy: Readonly<Record<SurfaceLocale, Readonly<LabsCopy>>> = {
  en: getWorldsMessages('en').labs.surface,
  vi: getWorldsMessages('vi').labs.surface,
};

export function resolveLabsCopy(
  locale: SurfaceLocale,
  overrides?: Partial<LabsCopy>
): LabsCopy {
  return { ...labsCopy[locale], ...overrides };
}

export const labsHref = '/worlds/labs';
export const labsAccessHref = '/worlds/labs/request-access';

export function formatNumber(locale: SurfaceLocale, value: number) {
  return new Intl.NumberFormat(locale === 'vi' ? 'vi-VN' : 'en-US').format(
    value
  );
}

export type SimulationStatus = 'idle' | 'running' | 'paused' | 'stopped';

export type SimulationBudget = {
  status: SimulationStatus;
  ticksUsed: number;
  tickBudget: number;
  /** Durable stop fence; `tripped` holds once the fence has stopped the run. */
  stopFence:
    | { state: 'armed' }
    | { state: 'tripped'; reason: 'budget' | 'manual' | 'error' };
  /** Server-side LLM spend cap for the current budget window. */
  llmSpend?: { used: number; cap: number } | null;
};

export type BudgetReadout = {
  /** 0–100, clamped; 100 when the budget is zero or invalid. */
  percent: number;
  remaining: number;
  nearLimit: boolean;
  exhausted: boolean;
};

export function readBudget(budget: SimulationBudget): BudgetReadout {
  const total = Number.isFinite(budget.tickBudget)
    ? Math.max(0, budget.tickBudget)
    : 0;
  const used = Number.isFinite(budget.ticksUsed)
    ? Math.max(0, budget.ticksUsed)
    : total;
  const remaining = Math.max(0, total - used);
  const percent = total === 0 ? 100 : Math.min(100, (used / total) * 100);
  return {
    percent: Math.round(percent),
    remaining,
    exhausted: remaining === 0,
    nearLimit: remaining > 0 && remaining < total * 0.1,
  };
}

export type ResearchSession = {
  id: string;
  name: string;
  note?: string | null;
  /** ISO timestamp. */
  startedAt: string;
};

export function filterSessions(
  sessions: readonly ResearchSession[],
  query: string
): ResearchSession[] {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return [...sessions];
  return sessions.filter((session) =>
    `${session.name}\n${session.note ?? ''}`
      .toLocaleLowerCase()
      .includes(needle)
  );
}

export type LabsAccessStatus = 'none' | 'pending' | 'approved' | 'rejected';

export const accessStatusLabel = {
  none: 'accessNone',
  pending: 'accessPending',
  approved: 'accessApproved',
  rejected: 'accessRejected',
} as const satisfies Record<LabsAccessStatus, keyof LabsCopy>;

export const accessStatusVariant = {
  none: 'secondary',
  pending: 'warning',
  approved: 'success',
  rejected: 'destructive',
} as const satisfies Record<LabsAccessStatus, string>;
