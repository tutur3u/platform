/**
 * The Day plan tab's data: Mira's daily request lists, read from one
 * Tuturuuu Tasks board, each item on the day it was planned for. Framework-free, so the Worker, the page and the
 * tests share one rule.
 *
 * An item belongs only to its own planned day (nothing carries over), and a
 * day's percentage counts only that day's items: the share that are done.
 */
export const DAY_PLAN_STATUSES = [
  'planned',
  'in_progress',
  'review',
  'done',
] as const;
export type DayPlanStatus = (typeof DAY_PLAN_STATUSES)[number];

export interface DayPlanOwner {
  name: string;
  initials: string;
}

/** The whole public item: nothing else leaves Tasks or reaches the page. */
export interface DayPlanItem {
  date: string;
  title: string;
  owner: DayPlanOwner | null;
  status: DayPlanStatus;
  progress: number;
  /** The promised time (the task's due date), an ISO timestamp. */
  due: string | null;
  key: string | null;
  url: string;
}

export interface DayPlanSnapshot {
  items: DayPlanItem[];
  /** When the Worker read the plan from Tasks for this view. */
  savedAt: string;
}

/**
 * What the Day plan shows. The public roadmap is identity-free, so its tab is
 * always `locked` and links to the staff page; that page reads Tasks with the
 * viewer's session and gets the plan, a sign-in prompt (no session), a
 * refusal (not a @tuturuuu.com account) or nothing (Tasks failed).
 */
export type DayPlanState =
  | { kind: 'ready'; plan: DayPlanSnapshot }
  | { kind: 'unavailable' }
  | { kind: 'locked' }
  | { kind: 'signin' }
  | { kind: 'forbidden' };

export type DayPlanLang = 'en' | 'vi';

/** The staff page, below the /roadmap basepath. */
export const DAY_PLAN_ROUTE: Readonly<Record<DayPlanLang, string>> = {
  en: '/day-plan',
  vi: '/vi/day-plan',
};

/** Sign-in on tuturuuu.com that comes back to the staff page. */
export function dayPlanSignInHref(lang: DayPlanLang) {
  const back = `/roadmap${DAY_PLAN_ROUTE[lang]}`;
  return `https://tuturuuu.com/login?returnUrl=${encodeURIComponent(back)}`;
}

export const DAY_PLAN_MAX_ITEMS = 1000;
/** The one link shape Tasks emits: a task page by its lowercase UUID. */
export const DAY_PLAN_TASK_URL =
  /^https:\/\/tuturuuu\.com\/tasks\/internal\/tasks\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
// A board ticket prefix (A-Z, digits, _ and -, up to 12) and a number.
const KEY = /^[A-Za-z0-9][A-Za-z0-9_-]{0,11}-\d{1,9}$/u;

/** Trimmed text of at most `max` characters, counted as Tasks clips them. */
function text(value: unknown, max: number) {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  return trimmed && Array.from(trimmed).length <= max ? trimmed : null;
}

function owner(value: unknown): DayPlanOwner | null | undefined {
  if (value === null) return null;
  if (!value || typeof value !== 'object') return undefined;
  const record = value as Record<string, unknown>;
  const name = text(record.name, 80);
  const initials = text(record.initials, 4);
  return name && initials ? { name, initials } : undefined;
}

/** One item, rebuilt from only the public fields; null when malformed. */
export function parseDayPlanItem(value: unknown): DayPlanItem | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  const date = typeof record.date === 'string' && DATE.test(record.date);
  const title = text(record.title, 200);
  const who = owner(record.owner);
  const status = DAY_PLAN_STATUSES.find((entry) => entry === record.status);
  const progress = record.progress;
  // A key that is not a ticket key only loses the key, never the item.
  const rawKey = text(record.key, 24);
  const key = rawKey && KEY.test(rawKey) ? rawKey : null;
  const dueAt =
    typeof record.due === 'string' && record.due.length <= 40
      ? Date.parse(record.due)
      : Number.NaN;
  if (record.due !== null && !Number.isFinite(dueAt)) return null;
  // Matched as sent, untrimmed: anything around the link rejects the item.
  const url = typeof record.url === 'string' ? record.url : '';
  if (!date || !title || who === undefined || !status) return null;
  if (typeof progress !== 'number' || !Number.isInteger(progress)) return null;
  if (progress < 0 || progress > 100) return null;
  if (!DAY_PLAN_TASK_URL.test(url)) return null;
  return {
    date: record.date as string,
    title,
    owner: who,
    status,
    progress,
    due: record.due === null ? null : new Date(dueAt).toISOString(),
    key,
    url,
  };
}

/** The Tasks reply to items; null when it is not a Day plan reply at all. */
export function parseDayPlanPayload(value: unknown): DayPlanItem[] | null {
  if (!value || typeof value !== 'object') return null;
  const items = (value as { items?: unknown }).items;
  if (!Array.isArray(items)) return null;
  return items
    .slice(0, DAY_PLAN_MAX_ITEMS)
    .map(parseDayPlanItem)
    .filter((item): item is DayPlanItem => item !== null);
}

/** An unfinished item whose promised time has passed. */
export function isOverdue(item: DayPlanItem, now: number) {
  return (
    item.status !== 'done' && item.due !== null && Date.parse(item.due) < now
  );
}

/** The person filter: null is everyone; otherwise an owner's name. */
export function itemsFor(
  items: readonly DayPlanItem[],
  date: string,
  person: string | null
) {
  return items.filter(
    (item) =>
      item.date === date && (person === null || item.owner?.name === person)
  );
}

/** The day's own items and the share of them that are done. */
export function dayStats(
  items: readonly DayPlanItem[],
  date: string,
  person: string | null
) {
  const own = itemsFor(items, date, person);
  const done = own.filter((item) => item.status === 'done').length;
  return {
    total: own.length,
    done,
    pct: own.length ? Math.round((done / own.length) * 100) : null,
  };
}

/** Everyone who owns an item, once each, in name order. */
export function peopleOf(items: readonly DayPlanItem[]) {
  const byName = new Map<string, DayPlanOwner>();
  for (const item of items)
    if (item.owner) byName.set(item.owner.name, item.owner);
  return [...byName.values()].sort((a, b) =>
    a.name.localeCompare(b.name, 'vi')
  );
}

/** "2026-12" for the month holding a YYYY-MM-DD day. */
export const monthOf = (day: string) => day.slice(0, 7);

export function shiftMonth(month: string, delta: number) {
  const [year = 1970, index = 1] = month.split('-').map(Number);
  const date = new Date(Date.UTC(year, index - 1 + delta, 1));
  return date.toISOString().slice(0, 7);
}

/** Whole Monday-first weeks covering the month. */
export function monthCells(month: string) {
  const first = Date.parse(`${month}-01T00:00:00Z`);
  const lead = (new Date(first).getUTCDay() + 6) % 7;
  const next = Date.parse(`${shiftMonth(month, 1)}-01T00:00:00Z`);
  const days = Math.round((next - first) / 86_400_000);
  const count = Math.ceil((lead + days) / 7) * 7;
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(first + (index - lead) * 86_400_000)
      .toISOString()
      .slice(0, 10);
    return { date, inMonth: monthOf(date) === month };
  });
}
