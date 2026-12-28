import { useMemo, useState } from 'react';
import type { ListGroup } from '../../components/virtual-table';
import { useI18n } from '../../i18n';
import { type Column, groupRows } from '../../lib/explorer-query';
import { useColumnWords } from '../../lib/list-state';

/** The rows under a heading for each value of a column, and which of them are open. */
export function useGroups<Row>(rows: Row[], columns: Column<Row>[], key: string | undefined) {
  const { t, language } = useI18n();
  const words = useColumnWords();
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const column = columns.find((item) => item.key === key);
  const parts = useMemo(() => column && groupRows(rows, column, language), [rows, column, language]);
  const id = (group: string) => `${key}:${group}`;
  // The same groups as long as nothing about them changed: the table maps all its rows again for new ones.
  const groups = useMemo(() => parts?.map((part): ListGroup<Row> => ({
    ...part, label: part.key === '' ? t('ex.noneOf', { field: column!.label }) : words.group(column!, part.key), open: !closed.has(`${key}:${part.key}`),
  })), [parts, column, words, closed, key, t]);
  const ordered = useMemo(() => parts ? parts.flatMap((part) => part.rows) : rows, [parts, rows]);
  return {
    groups,
    toggle: (group: string) => setClosed((before) => {
      const next = new Set(before);
      if (!next.delete(id(group))) next.add(id(group));
      return next;
    }),
    /** Every row in the order it is shown, for previous and next. */
    ordered,
  };
}
