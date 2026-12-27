import {
  searchWords,
  SIDE_LIMITS,
  type SideEnd,
  type SideGroup,
  type SideList,
  type SideRow,
} from '../../../../../src/shared/side/list';
import { plain } from '../../app/side';
import type { Language, useI18n } from '../../i18n';
import type { Row } from './calls';
import { formsSideText } from './side-texts';
import { plain as formPlain } from './words';

export type FormsSideWords = {
  t: ReturnType<typeof useI18n>['t'];
  language: Language;
};

export interface FormsInSide {
  all?: readonly Row[];
  /** The normalized search words that `groups` answers. */
  answers: string;
  /** Goes up when the sidebar search field should be cleared. */
  clears: number;
  selected?: string;
  /** Why the forms list could not be read. */
  fault?: string;
}

/** Midnight at the start of today and yesterday in local time. */
function daysOf(now: number): [today: number, yesterday: number] {
  const day = new Date(now);
  const today = day.setHours(0, 0, 0, 0);
  return [today, day.setDate(day.getDate() - 1)];
}

function whenIn(language: Language, now: number) {
  const today = new Date(now);
  const write = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(language, options);
  const time = write({ hour: '2-digit', minute: '2-digit' });
  const day = write({ day: 'numeric', month: 'short' });
  const long = write({ day: 'numeric', month: 'short', year: 'numeric' });
  return (at: number): string => {
    if (!at) return '';
    const then = new Date(at);
    if (then.toDateString() === today.toDateString()) return time.format(then);
    const isYear = then.getFullYear() === today.getFullYear();
    return (isYear ? day : long).format(then);
  };
}

export function isKnownFormId(
  rows: readonly Row[] | undefined,
  id: string
): boolean {
  return Boolean(rows?.some((row) => row.id === id));
}

export function formsShortcut(
  event: {
    key: string;
    metaKey: boolean;
    ctrlKey: boolean;
    altKey: boolean;
    shiftKey: boolean;
  },
  isShared: boolean
): 'new' | 'search' | null {
  if (!event.metaKey || event.shiftKey || event.altKey || event.ctrlKey)
    return null;
  const key = event.key.toLowerCase();
  if (key === 'n') return 'new';
  if (key === 'f' && isShared) return 'search';
  return null;
}

export function filterForms(
  rows: readonly Row[],
  query: string,
  untitled: string
): Row[] {
  const needle = searchWords(query).trim().toLocaleLowerCase();
  if (!needle) return [...rows];
  return rows.filter((row) => {
    const title = plain(formPlain(row.title)) || untitled;
    return title.toLocaleLowerCase().includes(needle);
  });
}

/** Builds the plain, localized `SideList` for Forms within `SIDE_LIMITS`. */
export function formsSideOf(
  forms: FormsInSide,
  { t, language }: FormsSideWords,
  now = Date.now()
): SideList {
  const { all, fault } = forms;
  const untitled = t('forms.untitled');
  const answers = searchWords(forms.answers);
  const query = answers.trim();
  const when = whenIn(language, now);
  const sideText = (
    key: Parameters<typeof formsSideText>[1],
    values?: Record<string, string | number>
  ) => formsSideText(language, key, values);

  const endOf = (changedAt: number): SideEnd | undefined => {
    const shown = when(changedAt);
    return shown
      ? { shown, said: sideText('changedAt', { when: shown }) }
      : undefined;
  };

  const rowOf = (row: Row): SideRow => ({
    id: row.id.slice(0, SIDE_LIMITS.id),
    text: plain(formPlain(row.title)) || untitled,
    icon: 'file',
    end: endOf(row.changed_at),
    menu: 'form',
  });

  const groups: SideGroup[] = [];
  let isEmpty = false;
  let hint: string | undefined;
  let heard: string | undefined;

  if (all && !fault) {
    const valid = all.filter(
      (row) => row.id.length > 0 && row.id.length <= SIDE_LIMITS.id
    );
    if (query) {
      const matched = filterForms(valid, query, untitled);
      const shown = matched.slice(0, SIDE_LIMITS.rows);
      if (shown.length > 0) {
        groups.push({ id: 'found', rows: shown.map(rowOf) });
      }
      isEmpty = shown.length === 0;
      if (matched.length === 0) heard = sideText('noMatch');
      else if (matched.length > SIDE_LIMITS.rows)
        heard = sideText('mostFound', { n: SIDE_LIMITS.rows });
      else
        heard = sideText(matched.length === 1 ? 'foundOne' : 'found', {
          n: matched.length,
        });
    } else {
      const shown = valid.slice(0, SIDE_LIMITS.rows);
      // The store gives no more than this, so there may be more.
      if (valid.length >= SIDE_LIMITS.rows) {
        hint = sideText('hintCap', { n: SIDE_LIMITS.rows });
      }
      const [today, yesterday] = daysOf(now);
      const add = (id: string, rows: Row[], text: string) => {
        if (rows.length > 0) groups.push({ id, text, rows: rows.map(rowOf) });
      };
      add(
        'today',
        shown.filter(({ changed_at: at }) => at >= today),
        sideText('today')
      );
      add(
        'yesterday',
        shown.filter(({ changed_at: at }) => at >= yesterday && at < today),
        sideText('yesterday')
      );
      add(
        'earlier',
        shown.filter(({ changed_at: at }) => at < yesterday),
        sideText('earlier')
      );
      isEmpty = shown.length === 0;
    }
  }

  return {
    app: 'forms',
    name: t('forms.title'),
    create: { id: 'new', text: t('forms.new') },
    search: {
      label: sideText('search'),
      answers,
      clears: forms.clears,
    },
    isLoading: !all && !fault,
    message: fault
      ? {
          text: plain(fault, SIDE_LIMITS.message),
          isFault: true,
          action: { id: 'again', text: t('app.retry') },
        }
      : isEmpty
        ? { text: sideText(query ? 'noMatch' : 'empty') }
        : undefined,
    groups,
    hint,
    selected: forms.selected,
    heard,
    menus: {
      form: [
        { id: 'duplicate', text: t('forms.copyForm') },
        {
          id: 'delete',
          text: t('forms.deleteForm'),
          isDanger: true,
          isDelete: true,
        },
      ],
    },
  };
}
