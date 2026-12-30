import { type Locale } from '../../l10n';

export type ClassScope = 'mine' | 'all';
export type ClassSessionPhase = 'inProgress' | 'upcoming' | 'done';

export interface ClassSession {
  id: string;
  groupId: string;
  startsAt: Date;
  endsAt: Date;
  groupName?: string | null;
  title?: string | null;
  status?: string | null;
}

const PHASE_ORDER: Record<ClassSessionPhase, number> = {
  inProgress: 0,
  upcoming: 1,
  done: 2,
};

export function sessionPhaseAt(
  session: ClassSession,
  now: Date
): ClassSessionPhase {
  const nowMs = now.getTime();
  if (nowMs < session.startsAt.getTime()) return 'upcoming';
  if (nowMs < session.endsAt.getTime()) return 'inProgress';
  return 'done';
}

/**
 * Drops cancelled sessions and sorts in-progress first, then upcoming by start
 * time, then finished sessions, breaking ties by id.
 */
export function orderTodaySessions(
  sessions: readonly ClassSession[],
  now: Date
): readonly ClassSession[] {
  return sessions
    .filter((session) => session.status !== 'cancelled')
    .sort((a, b) => {
      const byPhase =
        PHASE_ORDER[sessionPhaseAt(a, now)] -
        PHASE_ORDER[sessionPhaseAt(b, now)];
      if (byPhase !== 0) return byPhase;
      const byStart = a.startsAt.getTime() - b.startsAt.getTime();
      if (byStart !== 0) return byStart;
      return a.id.localeCompare(b.id);
    });
}

/**
 * Formats a session time using the active locale in 24-hour Hm form with a
 * deterministic HH:mm fallback.
 */
export function formatSessionHm(date: Date, locale: Locale = 'en'): string {
  try {
    return new Intl.DateTimeFormat(locale, {
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(date);
  } catch {
    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');
    return `${hours}:${minutes}`;
  }
}
