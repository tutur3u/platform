import type { SideList } from '../../../../../src/shared/side/list';
import { plain } from '../../app/side';
import type { useI18n } from '../../i18n';
import type { ItemApp, Row } from '../../office/calls';

export interface InSide {
  app: Exclude<ItemApp<never>['app'], 'docs'>;
  /** All of them, or what was found. Without it they are still being read. */
  rows?: Pick<Row, 'id' | 'title' | 'line'>[];
  /** They could not be read. */
  isFault: boolean;
  /** The words in the search field that this answers. */
  answers: string;
  /** Goes up when the field is to be emptied. */
  clears: number;
  /** The one that is open. */
  selected?: string;
}

const ICON = {
  sheets: 'Table',
  slides: 'Presentation',
  whiteboards: 'PenTool',
  vision: 'Image',
} as const satisfies Record<InSide['app'], string>;

/** The items of one app as the shared sidebar of the window shows them. */
export function itemsInSide(
  { app, rows, isFault, answers, clears, selected }: InSide,
  t: ReturnType<typeof useI18n>['t']
): SideList {
  const nothing =
    rows?.length === 0
      ? t(answers.trim() ? 'office.noMatch' : `${app}.none`)
      : undefined;
  return {
    app,
    name: t(`${app}.title`),
    create: { id: 'new', text: t(`${app}.new`) },
    search: { label: t(`${app}.search`), answers, clears },
    isLoading: !rows && !isFault,
    // A list that is there stays until a newer one comes.
    message:
      isFault && !rows
        ? {
            text: t('office.why.failed'),
            isFault: true,
            action: { id: 'again', text: t('app.retry') },
          }
        : nothing
          ? { text: nothing }
          : undefined,
    groups: rows?.length
      ? [
          {
            id: 'items',
            rows: rows.map(({ id, title, line }) => ({
              id,
              text: plain(title) || t('office.untitled'),
              icon: ICON[app],
              line: plain(line) || undefined,
            })),
          },
        ]
      : [],
    selected,
    heard: nothing,
  };
}
