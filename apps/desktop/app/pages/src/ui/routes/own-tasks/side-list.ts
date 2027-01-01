import {
  SIDE_LIMITS,
  type SideList,
  type SideRow,
} from '../../../../../src/shared/side/list';
import type { useI18n } from '../../i18n';
import type { Counts, List } from './calls';
import { colourOf, shownLists } from './rows';

export interface InSide {
  /** Undefined until they were read. */
  lists?: List[];
  counts?: Counts;
  /** What the page shows now. */
  at: string;
  /** Why the lists could not be read. */
  fault?: string;
  isReadOnly?: boolean;
  hasFleet?: boolean;
}

/** The lists of Tasks, as the sidebar of the window shows them. */
export function sideOf(
  { lists, counts, at, fault, isReadOnly = false, hasFleet }: InSide,
  { t }: Pick<ReturnType<typeof useI18n>, 't'>
): SideList {
  const counted = (
    n: number | undefined,
    what: 'open' | 'done',
    isPart = false
  ) => {
    // Nobody may read the number, or its absence, as all there is.
    if (isPart)
      return {
        shown: `${n ?? 0}+`,
        said: t(`ownTasks.${what}AtLeast`, { n: n ?? 0 }),
      };
    return n
      ? { shown: String(n), said: t(`ownTasks.${what}Count`, { n }) }
      : undefined;
  };
  const visible = shownLists(lists ?? [], at);
  // All, Done, New list and Trash stand there too.
  const limited = visible.slice(0, SIDE_LIMITS.rows - (hasFleet ? 5 : 4));
  const chosen = visible.find(({ id }) => id === at);
  if (chosen && !limited.includes(chosen)) limited[limited.length - 1] = chosen;
  const rowOf = ({ id, name, colour, open, isPart }: List): SideRow => ({
    id,
    text: name,
    colour: colourOf(colour),
    end: counted(open, 'open', isPart),
    ...(!isReadOnly && { menu: 'list' }),
  });
  const boards = Map.groupBy(limited, ({ board }) => board?.id ?? '');
  const newList = isReadOnly
    ? []
    : [{ id: 'new', text: t('ownTasks.newList'), icon: 'plus' } as const];
  const isRead = lists !== undefined;
  return {
    app: 'tasks',
    name: t('ownTasks.title'),
    ...(!isReadOnly && { create: { id: 'add', text: t('ownTasks.addTask') } }),
    isLoading: !isRead && !fault,
    message:
      fault && !isRead
        ? {
            text: fault,
            isFault: true,
            action: { id: 'again', text: t('app.retry') },
          }
        : undefined,
    selected: isRead ? at : undefined,
    hint:
      limited.length < visible.length ? t('ownTasks.someLists') : undefined,
    groups: isRead
      ? [
          {
            id: 'all',
            rows: [
              {
                id: 'open',
                text: t('ownTasks.open'),
                icon: 'tasks',
                end: counted(counts?.open, 'open', counts?.isPart),
              },
              ...(hasFleet ? [{
                id: 'fleet', text: t('ownTasks.fleet'), icon: 'graph',
              } as const] : []),
              {
                id: 'done',
                text: t('ownTasks.done'),
                icon: 'check',
                end:
                  counts?.done === undefined
                    ? undefined
                    : counted(counts.done, 'done', counts.isPart),
              },
            ],
          },
          ...(boards.size > 1
            ? [...boards].map(([id, some]) => ({
                id: `board ${id}`,
                text: some[0]?.board?.name || t('ownTasks.lists'),
                rows: some.map(rowOf),
              }))
            : [
                {
                  ...{ id: 'lists', text: t('ownTasks.lists') },
                  rows: [...limited.map(rowOf), ...newList],
                },
              ]),
          {
            id: 'last',
            rows: [{ id: 'trash', text: t('ownTasks.trash'), icon: 'trash' }],
          },
        ]
      : [],
    menus: isReadOnly
      ? {}
      : {
          list: [
            { id: 'rename', text: t('ownTasks.rename') },
            {
              id: 'delete',
              text: t('ownTasks.deleteList'),
              isDanger: true,
              isDelete: true,
            },
          ],
        },
  };
}
