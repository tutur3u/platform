import {
  SIDE_LIMITS,
  type SideList,
} from '../../../../../src/shared/side/list';
import type { useI18n } from '../../i18n';
import type { Row } from './model';

export function cmsList(
  sections: readonly Row[],
  entries: readonly Row[],
  chosen: string | undefined,
  selected: string | undefined,
  typed: string,
  clears: number,
  t: ReturnType<typeof useI18n>['t']
): SideList {
  const counts = new Map<string, number>();
  for (const { parent } of entries) {
    if (parent) counts.set(parent, (counts.get(parent) ?? 0) + 1);
  }
  const words = typed.trim().toLocaleLowerCase();
  const rows = chosen
    ? entries.filter(
        ({ parent, title, line }) =>
          parent === chosen &&
          `${title}\n${line}`.toLocaleLowerCase().includes(words)
      )
    : sections;
  const visible = rows.slice(0, SIDE_LIMITS.rows);
  return {
    app: 'cms',
    name: t('cms.name'),
    search: chosen
      ? { label: t('cms.search'), answers: typed, clears }
      : undefined,
    selected: visible.some(({ id }) => id === selected) ? selected : undefined,
    groups: rows.length
      ? [
          {
            id: chosen ? 'entries' : 'sections',
            rows: visible.map(({ id, title, line }) => {
              const count = String(counts.get(id) ?? 0);
              return {
                id,
                text: title.trim() || t('cms.untitled'),
                letters: Array.from(title.trim() || t('cms.untitled'))[0],
                line,
                end: chosen ? undefined : { shown: count, said: count },
              };
            }),
          },
        ]
      : [],
    message: rows.length
      ? undefined
      : {
          text: t(
            !chosen ? 'cms.noSections' : words ? 'cms.noMatch' : 'cms.none'
          ),
        },
    hint: entries.length >= SIDE_LIMITS.rows ? t('cms.most') : undefined,
  };
}
