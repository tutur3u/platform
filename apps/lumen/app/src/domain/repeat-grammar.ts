import type { Rule } from './repeat';
import type { RepeatFound, RepeatQuestion } from './repeat-words';

/** What the two languages share when they read a repeat. */
export type Unit = 'minute' | 'hour' | 'day' | 'week' | 'month' | 'quarter' | 'year';
export interface Draft extends Partial<Omit<Rule, 'freq' | 'interval'>> {
  unit: Unit; n?: number; ask?: RepeatQuestion; options?: RepeatFound['options']; start?: string;
  /** "for 6 weeks". */
  length?: { n: number; unit: Unit };
}
export interface Language {
  /** Where the phrase starts, and what it says. `loose` is text the person typed as a repeat. */
  base(text: string, loose: boolean, today: string): { at: number; end: number; draft: Draft } | null;
  /** What follows at this place: days, a time of day, a start or an end. Returns where it ends. */
  tail(rest: string, draft: Draft, today: string): number;
  /** Sentences that must never become an offer. */
  never(text: string): boolean;
  /** Whether the phrase only describes the word beside it: "Quarterly report". */
  named(before: string, phrase: string, rest: string): boolean;
  lunar(text: string, repeating: boolean): RegExpExecArray | null;
}

/** A pattern whose spaces match any white space and that never begins or ends within a word. */
export const words = (source: string, flags = '') => new RegExp(`(?<![\\p{L}\\p{N}])(?:${source.replaceAll(' ', '\\s+')})(?![\\p{L}\\p{N}])`, `u${flags}`);
export const starts = (source: string) => new RegExp(`^\\s*(?:${source.replaceAll(' ', '\\s+')})(?![\\p{L}\\p{N}])`, 'u');
export const two = (n: number) => String(n).padStart(2, '0');
/** The day itself, or its next return after today when no year is given. Null when it does not exist. */
export function dated(today: string, day: number, month: number, year?: number) {
  const real = (at: number) => {
    const text = `${at}-${two(month)}-${two(day)}`;
    const date = new Date(`${text}T00:00:00Z`);
    return !Number.isNaN(+date) && date.toISOString().startsWith(text) ? text : null;
  };
  if (year !== undefined) return real(year);
  const now = Number(today.slice(0, 4));
  const day0 = real(now);
  return day0 && day0 >= today ? day0 : real(now + 1);
}
export const lastOf = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
