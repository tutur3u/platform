import { ArrowDown, ArrowUp, X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { cn } from '@tuturuuu/utils/format';
import { type ReactNode, useDeferredValue, useMemo, useState } from 'react';
import { rowsIn } from '../../../previews/passage';
import type { TablePreview, TableSheet } from '../../../previews/table-types';
import { useI18n } from '../../i18n';
import { arrange, cellWriter, columnWidth, type Order } from '../../lib/table-order';
import { VirtualTable } from '../virtual-table';
import { usePlace } from './place';

/** Letters of a cell in its column, which is narrower than that. All of them stand below once it is pressed. */
const SHOWN = 300;

/** The sheets of a file. Every value is drawn as plain text. */
export function TableView({ table, name, note, finder }: { table: TablePreview; name: string; /** What is missing, and why. */ note?: ReactNode; /** Its file can be shown in Finder. */ finder?: boolean }) {
  const { t } = useI18n();
  const place = usePlace();
  // The sheet with most of what is looked for.
  const found = useMemo(() => {
    const all = place ? table.sheets.map((sheet) => rowsIn(sheet, place)) : [];
    const most = Math.max(0, ...all.map((rows) => rows.length));
    return most ? { sheet: all.findIndex((rows) => rows.length === most), rows: all } : undefined;
  }, [place, table]);
  const [chosen, setAt] = useState<number>();
  const at = chosen ?? found?.sheet ?? Math.max(0, table.sheets.findIndex(({ hidden }) => !hidden));
  const named = (item: TableSheet) => item.hidden ? t('files.sheetHidden', { name: item.name }) : item.name;
  const sheet = table.sheets[at];
  if (!sheet) return <div className="file-stage"><p>{t('files.noText')}</p></div>;
  return (
    <div className="file-stage table-stage">
      <Sheet key={at} sheet={sheet} name={sheet.name || name} note={note || table.kind === 'sheet' && t('files.sheetNote')} marked={found?.rows[at]} finder={finder} />
      {(table.sheets.length > 1 || table.more > 0) && (
        <div className="table-sheets" role="group" aria-label={t('preview.sheets')}>
          {table.sheets.map((item, index) => (
            <Button key={index} type="button" size="sm" variant={index === at ? 'secondary' : 'ghost'} className="h-7 max-w-48 shrink-0 px-2" aria-pressed={index === at} title={named(item)} onClick={() => setAt(index)}>
              <span className="truncate">{named(item)}</span>
            </Button>
          ))}
          {table.more > 0 && <span className="shrink-0 px-2 text-muted-foreground text-xs">{t('preview.moreSheets', { n: table.more })}</span>}
        </div>
      )}
    </div>
  );
}

function Sheet({ sheet, name, note, marked, finder }: { sheet: TableSheet; name: string; note?: ReactNode; finder?: boolean; /** Rows to go to. */ marked?: readonly number[] }) {
  const { t, language } = useI18n();
  const [words, setWords] = useState('');
  const [order, setOrder] = useState<Order>();
  const [open, setOpen] = useState<number>();
  const wanted = useDeferredValue(words);
  const write = useMemo(() => cellWriter(sheet.looks, language, (formula) => t('files.notCalculated', { formula })), [sheet, language, t]);
  const widths = useMemo(() => sheet.columns.map((_, column) => columnWidth(sheet, column, write)), [sheet, write]);
  const places = useMemo(() => arrange(sheet, wanted, order, language, write), [sheet, wanted, order, language, write]);
  const lit = useMemo(() => new Set(marked), [marked]);
  const count = (n: number) => n.toLocaleString(language);
  const nameOf = (column: number) => sheet.columns[column]!.name || t('preview.column', { n: column + 1 });
  const show = (place: number, column: number) => write(sheet.rows[place]![column] ?? '', sheet.columns[column]!.kind === 'date');
  const left = sheet.total - sheet.rows.length;
  const goesOn = t(finder ? 'preview.cellCutFinder' : 'preview.cellCut');
  const shownRow = open !== undefined && sheet.rows[open] ? open : undefined;
  return <>
    <div className="pdf-search" role="search">
      <Input type="search" value={words} maxLength={200} aria-label={t('preview.filter')} placeholder={t('preview.filter')} className="h-8" onChange={(event) => setWords(event.target.value)} />
      <output aria-live="polite">{wanted.trim() ? t('preview.rowsOf', { n: count(places.length), all: count(sheet.rows.length) }) : t(sheet.rows.length === 1 ? 'preview.row' : 'preview.rows', { n: count(sheet.rows.length) })}</output>
    </div>
    <div className="table-body">
      {sheet.above.length > 0 && <p className="table-above" title={sheet.above.join('\n')}>{sheet.above.join(' · ')}</p>}
      <VirtualTable rows={places} columns={sheet.columns.length + 1} fill label={name} goTo={marked?.length ? places.indexOf(marked[0]!) : undefined}
        head={<tr>
          <th scope="col" className="list-pinned h-9 border-b px-2 text-right font-normal text-muted-foreground text-xs"><span className="sr-only">{t('preview.rowNumber')}</span>#</th>
          {sheet.columns.map((column, index) => {
            const sorted = order?.column === index ? order.down ? 'descending' : 'ascending' : undefined;
            const Icon = sorted === 'descending' ? ArrowDown : ArrowUp;
            return (
              <th key={index} scope="col" aria-sort={sorted} className="h-9 border-b px-2 font-medium text-muted-foreground">
                <button type="button" title={nameOf(index)} className={cn('group/sort flex items-center gap-1 rounded-sm hover:text-foreground', widths[index], column.kind === 'number' && 'flex-row-reverse')}
                  onClick={() => setOrder(sorted === 'descending' ? undefined : { column: index, down: sorted === 'ascending' })}>
                  <span className="truncate">{nameOf(index)}</span>
                  <Icon aria-hidden="true" className={cn('size-3.5 shrink-0', !sorted && 'opacity-0 group-hover/sort:opacity-60 group-focus-visible/sort:opacity-60')} />
                </button>
              </th>
            );
          })}
        </tr>}>
        {(place, height) => (
          <tr key={place} data-row={place === shownRow ? 'open' : lit.has(place) ? 'found' : ''} className={height}>
            <th scope="row" className="list-pinned border-b px-0 text-right font-normal text-xs">
              <button type="button" className="row-title min-h-6 w-full rounded-sm px-2 text-right text-muted-foreground tabular-nums hover:text-foreground" aria-expanded={place === shownRow}
                aria-label={t('preview.showRow', { n: sheet.at[place]! })} title={t('preview.showRow', { n: sheet.at[place]! })} onClick={() => setOpen(place === shownRow ? undefined : place)}>{sheet.at[place]}</button>
            </th>
            {sheet.columns.map((column, index) => {
              const text = show(place, index);
              return <td key={index} className="border-b px-2 py-0">{text.length > SHOWN
                ? <button type="button" title={t('preview.wholeCell')} aria-expanded={place === shownRow} className={cn('block truncate rounded-sm text-left', widths[index])} onClick={() => setOpen(place)}>{text.slice(0, SHOWN)}…</button>
                : <div title={text.length > 12 ? text : undefined} className={cn('truncate', widths[index], Array.isArray(sheet.rows[place]![index]) && 'text-right tabular-nums')}>{text}</div>}</td>;
            })}
          </tr>
        )}
      </VirtualTable>
      {!places.length && <p role="status" className="table-none">{t(sheet.rows.length ? 'files.notFound' : 'preview.noRows')}</p>}
    </div>
    {shownRow !== undefined && (
      <section className="table-row" aria-label={t('preview.showRow', { n: sheet.at[shownRow]! })}>
        <Button type="button" size="icon" variant="ghost" className="float-right size-7" aria-label={t('app.close')} title={t('app.close')} onClick={() => setOpen(undefined)}><X aria-hidden="true" /></Button>
        <dl>{sheet.columns.map((_, index) => show(shownRow, index) && <div key={index}><dt>{nameOf(index)}</dt><dd>{show(shownRow, index)}{sheet.cut?.some(([at, column]) => at === sheet.at[shownRow] && column === index) && <strong className="mt-1 block font-medium">{goesOn}</strong>}</dd></div>)}</dl>
      </section>
    )}
    {(note || left > 0 || sheet.moreColumns > 0 || sheet.cut) && <p role="note" className="table-note">{[left > 0 && t('preview.rowsMost', { n: count(sheet.rows.length), all: count(sheet.total) }), sheet.moreColumns > 0 && t('preview.columnsMost', { n: count(sheet.moreColumns) }), sheet.cut && goesOn, note].filter(Boolean).map((part, index) => <span key={index}>{index > 0 && ' '}{part}</span>)}</p>}
  </>;
}
