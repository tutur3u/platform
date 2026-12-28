import type { useI18n } from '../../i18n';
import type { Chat, RunState } from './types';

type Words = Pick<ReturnType<typeof useI18n>, 't' | 'language'>;

/** One row, ready to be drawn. Only words and marks, so another part of the app can draw it too. */
export interface Row {
  id: string;
  text: string;
  /** One thing only: what is being written, else what is new, else the time. */
  end: { shown?: string; mark?: 'busy' | 'new'; said: string };
}
export interface Group {
  id: 'found' | 'pinned' | 'today' | 'yesterday' | 'earlier' | 'archived';
  /** Missing for what was found, which is one list. */
  text?: string;
  rows: Row[];
}

/** The start of the day of this moment, and of the one before. A day isn't always 24 hours. */
function daysOf(now: number) {
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  const today = day.getTime();
  day.setDate(day.getDate() - 1);
  return { today, yesterday: day.getTime() };
}
const formsOf = (language: string) => (language === 'vi' ? 'vi' : 'en-GB');

/** Short enough for the end of a row: the time today and yesterday, else the day. */
export function shortTime(at: number, now: number, language: string) {
  const isThisYear = new Date(at).getFullYear() === new Date(now).getFullYear();
  const form: Intl.DateTimeFormatOptions =
    at >= daysOf(now).yesterday
      ? { hour: '2-digit', minute: '2-digit', hour12: false }
      : {
          day: 'numeric',
          month: language === 'vi' ? 'numeric' : 'short',
          ...(!isThisYear && { year: 'numeric' }),
        };
  return new Intl.DateTimeFormat(formsOf(language), form).format(at);
}
const wholeTime = (at: number, language: string) =>
  new Intl.DateTimeFormat(formsOf(language), {
    dateStyle: 'full',
    timeStyle: 'short',
  }).format(at);

/** The chats as the list shows them. Without a search they stand by day, and an empty group is left out. */
export function groupsOf(
  chats: readonly Chat[],
  {
    states,
    open,
    now,
    isSearch,
    t,
    language,
  }: Words & {
    states: ReadonlyMap<string, RunState>;
    open?: string;
    now: number;
    isSearch: boolean;
  }
): Group[] {
  const { today, yesterday } = daysOf(now);
  const endOf = ({ id, updatedAt }: Chat): Row['end'] => {
    const state = states.get(id);
    if (state === 'waiting' || state === 'writing')
      return { mark: 'busy', said: t('chat.app.writing') };
    if (state === 'done' && id !== open)
      return { mark: 'new', said: t('chat.app.newAnswer') };
    return {
      shown: shortTime(updatedAt, now, language),
      said: wholeTime(updatedAt, language),
    };
  };
  const placeOf = ({ archived, pinned, updatedAt }: Chat): Group['id'] => {
    if (isSearch) return 'found';
    if (archived) return 'archived';
    if (pinned) return 'pinned';
    if (updatedAt >= today) return 'today';
    return updatedAt >= yesterday ? 'yesterday' : 'earlier';
  };
  const groups: Group[] = [
    { id: 'found', rows: [] },
    { id: 'pinned', text: t('chat.app.pinned'), rows: [] },
    { id: 'today', text: t('chat.app.today'), rows: [] },
    { id: 'yesterday', text: t('chat.app.yesterday'), rows: [] },
    { id: 'earlier', text: t('chat.app.earlier'), rows: [] },
    { id: 'archived', text: t('chat.app.archived'), rows: [] },
  ];
  const byId = new Map(groups.map((group) => [group.id, group.rows]));
  for (const chat of [...chats].sort((a, b) => b.updatedAt - a.updatedAt))
    byId.get(placeOf(chat))?.push({
      id: chat.id,
      text: chat.title || t('chat.app.untitled'),
      end: endOf(chat),
    });
  return groups.filter(({ rows }) => rows.length > 0);
}
