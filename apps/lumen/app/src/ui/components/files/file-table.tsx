import { useQuery } from '@tanstack/react-query';
import { type ReactNode, useMemo } from 'react';
import { csvTable } from '../../../previews/csv';
import { useI18n } from '../../i18n';
import { tableQuery } from '../../previews-api';
import { TableView } from './table-view';

/** The tables of a file as the service reads them. */
export function SavedTable({ address, name, words }: { address: string; name: string; /** Shown instead when they cannot be read. */ words: ReactNode }) {
  const table = useQuery(tableQuery(address));
  if (table.isPending) return <div className="file-stage" />;
  return table.data ? <TableView table={table.data} name={name} /> : words;
}

/** A CSV file from a text that is here already. `cut`: more follows in the file itself. */
export function TextTable({ text, name, cut }: { text: string; name: string; cut: boolean }) {
  const { t, language } = useI18n();
  const sheet = useMemo(() => csvTable(text, { cut }), [text, cut]);
  return <TableView table={{ sheets: [sheet], more: 0 }} name={name} note={cut && t('preview.rowsKept', { n: sheet.total.toLocaleString(language) })} />;
}
