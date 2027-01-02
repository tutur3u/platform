import {
  SIDE_LIMITS,
  type SideList,
} from '../../../../../src/shared/side/list';
import { plain } from '../../app/side';
import type { useI18n } from '../../i18n';
import { MOST, MOST_FOUND } from './calls';
import { initials, type Row } from './draft';

export interface InSide {
  /** All of them, or what was found. Without it they are still being read. */
  rows?: Row[];
  /** Why they could not be read, in the person's words. */
  fault?: string;
  /** The words in the search field that this answers. */
  answers: string;
  /** Goes up when the field is to be emptied. */
  clears: number;
  /** The one that is open. */
  selected?: string;
}

/** The people as the shared sidebar of the window shows them. */
export function contactsInSide(
  { rows, fault, answers, clears, selected }: InSide,
  t: ReturnType<typeof useI18n>['t']
): SideList {
  const isSearch = answers.trim() !== '';
  const shown = rows?.slice(0, SIDE_LIMITS.rows) ?? [];
  const isCut = rows && rows.length >= (isSearch ? MOST_FOUND : MOST);
  const nothing =
    rows?.length === 0
      ? t(isSearch ? 'contacts.noMatch' : 'contacts.none')
      : undefined;
  return {
    app: 'contacts',
    name: t('contacts.title'),
    create: { id: 'new', text: t('contacts.new') },
    search: { label: t('contacts.search'), answers, clears },
    isLoading: !rows && fault === undefined,
    // A list that is there stays until a newer one comes.
    message:
      fault !== undefined && !rows
        ? {
            text: fault,
            isFault: true,
            action: { id: 'again', text: t('app.retry') },
          }
        : nothing
          ? { text: nothing }
          : undefined,
    groups: shown.length
      ? [
          {
            id: 'people',
            rows: shown.map(({ id, name, line }) => {
              const letters = initials(name);
              return {
                id,
                text: plain(name) || t('contacts.new'),
                line: plain(line) || undefined,
                initials: letters || undefined,
                icon: letters ? undefined : ('people' as const),
              };
            }),
          },
        ]
      : [],
    hint: isCut
      ? t(isSearch ? 'contacts.mostFound' : 'contacts.most')
      : undefined,
    // The sidebar is told of no row that it was not given.
    selected: shown.some(({ id }) => id === selected) ? selected : undefined,
    heard: nothing,
  };
}
