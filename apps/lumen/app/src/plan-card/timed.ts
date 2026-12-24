import { isDay, readDay } from '../chat-changes/days';
import { ends, escape, says } from '../chat-changes/words';
import type { CheckContext } from './check';
import { AND } from './said';
import { NEW, type PlanStep, type PlanView } from './types';

/** "2019", "tháng 3", "3/2024": a time without a day, which no field for a date can take. */
const YEAR = /^(?:19|20)\d{2}$/;
const PART = /^(?:(?:tháng|thg) ?\d{1,2}|(?:0?[1-9]|1[0-2])[/.-](?:19|20)\d{2})$/iu;
/** A month by itself, as it is written with a capital: "may" and "march" are words of their own. */
const MONTH = /^(?:January|February|March|April|May|June|July|August|September|October|November|December)$/;

/** The times that a text names: a day when it is one, or null for a month or a year. Each is as long as it is written: "3 May 2026" is one, and no year besides. */
function timesIn(text: string, today: string, dayFirst: boolean): (string | null)[] {
  const words = text.split(/\s+/).map((word) => word.replace(/^[("“]+|[)"”.,;:!?]+$/g, '')).filter(Boolean);
  const found: (string | null)[] = [];
  for (let at = 0; at < words.length; at += 1) {
    for (let count = Math.min(6, words.length - at); count; count -= 1) {
      const part = words.slice(at, at + count).join(' ');
      // "Mai" is a name as well as tomorrow, so a day has to have a number.
      const day = /\d/.test(part) ? readDay(part, today, dayFirst) : null;
      if (!day && !YEAR.test(part) && !PART.test(part) && !MONTH.test(part)) continue;
      found.push(day);
      at += count - 1;
      break;
    }
  }
  return found;
}

/**
 * New connections that the message names a time for, such as "works at Harbour since March". A connection has no place
 * for it yet, so the card says that instead of dropping it in silence. A day that another step writes down is kept there.
 */
export function timedLinks(steps: readonly PlanStep[], { said, today, dayFirst }: Pick<CheckContext, 'said' | 'today' | 'dayFirst'>, titleOf: (id: string) => string): PlanView['left'] {
  const kept = new Set(steps.flatMap((step) => step.do === 'edit' ? [step.after] : step.do === 'add' ? Object.values(step.data) : []).filter((value) => typeof value === 'string' && isDay(value)));
  const name = (ref: string) => {
    const added = steps.find((step) => step.do === 'add' && ref === `${NEW}${step.id}`);
    return added?.do === 'add' ? String(Object.values(added.data)[0] ?? '') : ref.startsWith(NEW) ? '' : titleOf(ref);
  };
  const parts = said.filter(({ own }) => own).flatMap(({ text }) => text.split(AND));
  const found = steps.flatMap((step): string[] => {
    if (step.do !== 'connect') return [];
    const names = [step.from, step.to].map(name).filter(Boolean);
    const about = parts.filter((part) => (step.label && says(part, step.label)) || names.some((title) => ends(title).some((each) => says(part, each))));
    // A year in a title is a part of the title.
    const bare = (about.length ? about : parts.length === 1 ? parts : []).map((part) => names.reduce((rest, title) => rest.replace(new RegExp(escape(title), 'giu'), ' '), part));
    return bare.flatMap((part) => timesIn(part, today, dayFirst)).some((day) => !day || !kept.has(day)) ? [step.from] : [];
  });
  return [...new Set(found)].map((recordId) => ({ reason: 'time', recordId }));
}
