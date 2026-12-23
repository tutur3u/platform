import { LumenError } from '../errors';

/** A year, a month or a day, as people often know no more than that. */
const PART = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/;

export function factDate(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  const text = typeof value === 'string' ? value.trim() : '';
  const parts = PART.exec(text);
  if (!parts) throw new LumenError('fact_date');
  const [, year, month = '01', day = '01'] = parts;
  const time = Date.UTC(Number(year), Number(month) - 1, Number(day));
  if (new Date(time).toISOString().slice(0, 10) !== `${year}-${month}-${day}`) throw new LumenError('fact_date');
  return text;
}

/** "2026" and "2026-03" are not in the wrong order: only as much as both say is compared. */
export function checkOrder(from: string | null, until: string | null) {
  if (!from || !until) return;
  const most = Math.min(from.length, until.length);
  if (from.slice(0, most) > until.slice(0, most)) throw new LumenError('fact_order');
}

/** The day it is where this computer is. */
export const localDay = (time: number) => new Date(time - new Date(time).getTimezoneOffset() * 60_000).toISOString().slice(0, 10);

/**
 * Whether a fact holds today, by its own dates. "2026" may already have begun, so only a date that
 * is surely ahead counts as ahead.
 */
export function standing(fact: { past: boolean; from: string | null; until: string | null }, today: string): 'ahead' | 'now' | 'over' {
  const ahead = (date: string | null) => date !== null && date > today.slice(0, date.length);
  return ahead(fact.from) ? 'ahead' : !fact.past || ahead(fact.until) ? 'now' : 'over';
}
