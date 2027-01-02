import {
  SIDE_LIMITS,
  type SideList,
} from '../../../../../src/shared/side/list';
import { plain } from '../../app/side';
import type { useI18n } from '../../i18n';
import type { Shown } from './tree';

export interface InSide {
  /** The tree without what is folded away, or what was found. Without it they are still being read. */
  rows?: Shown[];
  isFault: boolean;
  /** The words in the search field that this answers. */
  answers: string;
  /** Goes up when the field is to be emptied. */
  clears: number;
  /** The one that is open. */
  selected?: string;
  heard?: string;
}

/** The documents as the shared sidebar of the window shows them. */
export function docsInSide(
  { rows, isFault, answers, clears, selected, heard }: InSide,
  t: ReturnType<typeof useI18n>['t']
): SideList {
  const isSearch = answers.trim() !== '';
  const shown = rows?.slice(0, SIDE_LIMITS.rows) ?? [];
  const inside = { id: 'new-inside', text: t('docs.newInside') };
  return {
    app: 'docs',
    name: t('docs.title'),
    create: { id: 'new', text: t('docs.new') },
    search: { label: t('docs.search'), answers, clears },
    isLoading: !rows && !isFault,
    // A list that is there stays until a newer one comes.
    message:
      isFault && !rows
        ? {
            text: t('office.why.failed'),
            isFault: true,
            action: { id: 'again', text: t('app.retry') },
          }
        : rows?.length === 0
          ? { text: t(isSearch ? 'office.noMatch' : 'docs.none') }
          : undefined,
    groups: shown.length
      ? [
          {
            id: 'items',
            rows: shown.map((row) => ({
              id: row.id,
              text: plain(row.title) || t('office.untitled'),
              icon: 'FileText' as const,
              line: plain(row.line) || undefined,
              depth: Math.min(row.level, SIDE_LIMITS.depth),
              isFolded: row.hasInside ? !row.isUnfolded : undefined,
              menu: isSearch
                ? undefined
                : row.parent === null
                  ? 'page'
                  : 'inside',
            })),
          },
        ]
      : [],
    hint:
      rows && rows.length > SIDE_LIMITS.rows
        ? t('docs.first', { n: SIDE_LIMITS.rows })
        : undefined,
    // The sidebar is told of no row that it was not given.
    selected: shown.some(({ id }) => id === selected) ? selected : undefined,
    heard,
    menus: {
      page: [inside],
      inside: [inside, { id: 'move-to-top', text: t('docs.toTop') }],
    },
  };
}
