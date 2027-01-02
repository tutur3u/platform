import type {
  SideEnd,
  SideGroup,
  SideList,
  SideRow,
} from '../../../../../src/shared/side/list';
import { plain } from '../../app/side';
import type { useI18n } from '../../i18n';
import type { Row } from './calls';
import { rowsOf, type Shown, whenIn } from './rows';

type Words = Pick<ReturnType<typeof useI18n>, 't' | 'language'>;

export interface InSide {
  readOnly?: boolean;
  all?: Row[];
  /** What was found. Without it, all notes are shown by day. */
  found?: Pick<Row, 'id' | 'name' | 'line'>[];
  /** The words in the search field that this answers. */
  answers: string;
  /** Goes up when the field is to be emptied. */
  clears: number;
  isArchiveOpen: boolean;
  selected?: string;
  /** Why the notes could not be read. */
  fault?: string;
  hint?: string;
  heard?: string;
}

/** Midnight at the start of today, and of yesterday, also when a clock changed between them. */
function daysOf(now: number): [today: number, yesterday: number] {
  const day = new Date(now);
  const today = day.setHours(0, 0, 0, 0);
  return [today, day.setDate(day.getDate() - 1)];
}

/** The notes as the shared sidebar of the window shows them. */
export function sideOf(
  notes: InSide,
  { t, language }: Words,
  now = Date.now()
): SideList {
  const { all, found, fault } = notes;
  const when = whenIn(language, now);
  const endOf = ({ elsewhere, changed_at }: Shown): SideEnd | undefined => {
    if (elsewhere)
      return { shown: t('ownNotes.archive'), said: t('ownNotes.archive') };
    const shown = when(changed_at);
    return shown
      ? { shown, said: t('ownNotes.changedAt', { when: shown }) }
      : undefined;
  };
  const rowOf = (row: Shown): SideRow => ({
    id: row.id,
    text: plain(row.name) || t('ownNotes.untitled'),
    icon: 'FileText',
    line: row.line || undefined,
    end: endOf(row),
    menu: notes.readOnly ? undefined : row.archived ? 'archived' : 'note',
  });

  const groups: SideGroup[] = [];
  const add = (id: string, rows: Shown[], text?: string) => {
    if (rows.length) groups.push({ id, text, rows: rows.map(rowOf) });
  };
  let isEmpty = false;
  if (all && !fault && found) {
    const rows = rowsOf(all, 'inbox', found);
    add('found', rows);
    isEmpty = rows.length === 0;
  } else if (all && !fault) {
    const rows = rowsOf(all, 'inbox');
    const [today, yesterday] = daysOf(now);
    const between = (from: number, to: number) =>
      rows.filter(({ changed_at: at }) => at >= from && at < to);
    add('today', between(today, Infinity), t('ownNotes.today'));
    add('yesterday', between(yesterday, today), t('ownNotes.yesterday'));
    add('earlier', between(-Infinity, yesterday), t('ownNotes.earlier'));
    isEmpty = rows.length === 0;
    const archived = rowsOf(all, 'archive');
    const { length: n } = archived;
    if (n)
      groups.push({
        id: 'archive',
        text: t('ownNotes.archive'),
        isFolded: !notes.isArchiveOpen,
        end: {
          shown: String(n),
          said: t(n === 1 ? 'ownNotes.countOne' : 'ownNotes.count', { n }),
        },
        rows: notes.isArchiveOpen ? archived.map(rowOf) : [],
      });
  }
  const remove = {
    id: 'delete',
    text: t('ownNotes.delete'),
    isDanger: true,
    isDelete: true,
  };
  return {
    app: 'notes',
    name: t('ownNotes.title'),
    create: notes.readOnly ? undefined : { id: 'new', text: t('ownNotes.new') },
    search: {
      label: t('ownNotes.search'),
      answers: notes.answers,
      clears: notes.clears,
    },
    isLoading: !all && !fault,
    message: fault
      ? {
          text: fault,
          isFault: true,
          action: notes.readOnly ? undefined : { id: 'again', text: t('app.retry') },
        }
      : isEmpty
        ? { text: t(found ? 'ownNotes.noMatch' : notes.readOnly ? 'ownNotes.emptyInbox' : 'ownNotes.empty') }
        : undefined,
    groups,
    hint: notes.hint,
    selected: notes.selected,
    heard: notes.heard || undefined,
    menus: notes.readOnly ? undefined : {
      note: [{ id: 'archive', text: t('ownNotes.putAway') }, remove],
      archived: [{ id: 'restore', text: t('ownNotes.restore') }, remove],
    },
  };
}
