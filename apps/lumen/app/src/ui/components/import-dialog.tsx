import { FileUp, TriangleAlert } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@tuturuuu/ui/dialog';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';
import { toast } from '@tuturuuu/ui/sonner';
import { Textarea } from '@tuturuuu/ui/textarea';
import { useId, useMemo, useState } from 'react';
import { FACT_LIMITS } from '../../facts/types';
import { useI18n } from '../i18n';
import { counted } from '../lib/counted';
import { importChunks } from '../lib/import-chunks';
import { MAX_ROWS, type ParsedTable, parseImport } from '../lib/import-parse';
import { longest, planImport, withoutAdded } from '../lib/import-plan';
import { guessMapping } from '../lib/records';
import { api } from '../api';
import { useInvalidate } from '../queries';
import type { Collection, Field, StoredRecord } from '../types';

const SKIP = '__skip__';
const ONE = '__one__';
const SOURCE = /^(source|sources|nguồn|nguồn gốc)$/i;

/** Adds records from a CSV or JSON file, or pasted text, with each column matched to a field. */
export function ImportDialog({
  open,
  onOpenChange,
  collection,
  onImported,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  collection: Collection;
  onImported: (records: StoredRecord[]) => void;
}) {
  const { t, language, fieldLabel, errorMessage } = useI18n();
  const fileId = useId();
  const pasteId = useId();
  const sourceId = useId();
  const invalidate = useInvalidate();
  const [table, setTable] = useState<ParsedTable | null>(null);
  const [mapping, setMapping] = useState<Record<string, string | null>>({});
  const [text, setText] = useState('');
  /** The column that names the source of each row, ONE for the text below, or SKIP. */
  const [from, setFrom] = useState(SKIP);
  const [origin, setOrigin] = useState('');
  const [busy, setBusy] = useState(false);
  /** What was already added when an import stopped. The table then holds only the rest. */
  const [saved, setSaved] = useState<StoredRecord[]>([]);

  const load = (content: string, name?: string) => {
    try {
      const parsed = parseImport(content, name);
      if (!parsed.rows.length) throw new Error('empty');
      const columns: Field[] = parsed.columns.map((column) => ({ key: column, label: column, type: 'text' }));
      setTable(parsed);
      setSaved([]);
      const guess = guessMapping(columns, collection.fields);
      setMapping(guess);
      setFrom(parsed.columns.find((column) => SOURCE.test(column.trim()) && !Object.values(guess).includes(column)) ?? SKIP);
    } catch {
      toast.error(t('import.unreadable'));
    }
  };

  const plan = useMemo(() => (table ? planImport(table, collection.fields, mapping) : null), [table, collection.fields, mapping]);
  // A dataset with a field for it is filled like any other field.
  const asks = !collection.fields.some((field) => SOURCE.test(field.key) || SOURCE.test(field.label.trim()));
  const sourceOf = (row: ParsedTable['rows'][number]) => (asks && from !== SKIP ? String((from === ONE ? origin : row[from]) ?? '').trim() : '');
  const cut = plan?.items.filter(({ row }) => sourceOf(row).length > FACT_LIMITS.value).length ?? 0;
  const unused = plan?.unused.filter((column) => !asks || column !== from) ?? [];
  const number = (value: number) => value.toLocaleString(language);
  const short = (value: string) => (value.length > 40 ? `${value.slice(0, 40)}…` : value);
  const left = [
    table?.over ? t('import.over', { max: number(MAX_ROWS), n: number(table.over) }) : '',
    ...(plan?.losses ?? []).map(({ field, kind, count, value, result }) => t(`import.${kind}`, {
      field: fieldLabel(collection, field), n: number(count), value: short(value), result: short(result), max: number(kind === 'cut' ? longest(field) : 0),
    })),
    cut ? t('import.sourceCut', { n: number(cut), most: number(FACT_LIMITS.value) }) : '',
    unused.length ? t('import.unused', { names: unused.join(', ') }) : '',
  ].filter(Boolean);

  const run = async () => {
    if (!table || !plan) return;
    const { items: usable, skipped } = plan;
    setBusy(true);
    const created = [...saved];
    let added = 0;
    let unresolved = 0;
    const relations = collection.fields.some((field) => field.type === 'relation' && mapping[field.key]);
    try {
      for (const chunk of importChunks(usable.map(({ row, data }) => ({ data, origin: sourceOf(row).slice(0, FACT_LIMITS.value) || null })))) {
        const items = chunk.map(({ data }) => data);
        const origins = chunk.some((item) => item.origin) ? { label: t('import.source'), values: chunk.map((item) => item.origin) } : undefined;
        if (relations) {
          // Titles in relation columns are matched to records of the target collection.
          const result = await api<{ records: StoredRecord[]; unresolved: unknown[] }>(
            `/api/collections/${collection.id}/records/bulk`,
            { method: 'POST', body: { items, source: 'import', resolveRelations: true, origins } }
          );
          created.push(...result.records);
          unresolved += result.unresolved.length;
        } else {
          created.push(
            ...(await api<StoredRecord[]>(`/api/collections/${collection.id}/records/bulk`, {
              method: 'POST',
              body: { items, source: 'import', origins },
            }))
          );
        }
        added += chunk.length;
      }
      void invalidate();
      onImported(created);
      const notes = [
        skipped ? t('import.skipped', { n: skipped }) : '',
        unresolved ? t('import.unresolved', { n: unresolved }) : '',
      ].filter(Boolean);
      (unresolved ? toast.warning : toast.success)(t(counted('import.done', created.length), { n: created.length }), {
        description: notes.length ? notes.join(' ') : undefined,
      });
      setTable(null);
      setSaved([]);
      setText('');
      onOpenChange(false);
    } catch (error) {
      if (added) {
        void invalidate();
        // Only the rest stays here, so Import again goes on where it stopped.
        setTable(withoutAdded(table, new Set(usable.slice(0, added).map(({ row }) => row))));
        setSaved(created);
      }
      toast.error(created.length ? `${t('import.partial', { n: created.length })} ${errorMessage(error)}` : errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('import.title')}</DialogTitle>
          <DialogDescription>{t('import.help')}</DialogDescription>
        </DialogHeader>
        {!table ? (
          <div className="space-y-4">
            <label
              htmlFor={fileId}
              className="flex cursor-pointer flex-col items-center gap-2 rounded-lg border border-dashed p-8 text-center hover:bg-accent focus-within:ring-2 focus-within:ring-ring"
            >
              <FileUp className="size-6 text-muted-foreground" aria-hidden="true" />
              <span className="font-medium text-sm">{t('import.choose')}</span>
              <span className="text-muted-foreground text-xs">CSV, JSON</span>
              <input
                id={fileId}
                type="file"
                accept=".csv,.json,text/csv,application/json"
                className="sr-only"
                onChange={async (event) => {
                  const file = event.target.files?.[0];
                  if (file) load(await file.text(), file.name);
                  event.target.value = '';
                }}
              />
            </label>
            <div className="space-y-2">
              <Label htmlFor={pasteId}>{t('import.paste')}</Label>
              <Textarea id={pasteId} rows={5} value={text} placeholder={t('import.pastePlaceholder')} onChange={(event) => setText(event.target.value)} />
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <p className="text-sm">{t('import.found', { n: table.rows.length, c: table.columns.length })}</p>
            <div className="grid gap-3 sm:grid-cols-2">
              {collection.fields.map((field) => (
                <div key={field.key} className="space-y-1.5">
                  <Label className="text-xs">{fieldLabel(collection, field)}</Label>
                  <Select
                    value={mapping[field.key] ?? SKIP}
                    onValueChange={(value) => setMapping({ ...mapping, [field.key]: value === SKIP ? null : value })}
                  >
                    <SelectTrigger className="w-full" aria-label={fieldLabel(collection, field)}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={SKIP}>{t('import.leaveEmpty')}</SelectItem>
                      {table.columns.map((column) => (
                        <SelectItem key={column} value={column}>
                          {column}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              ))}
            </div>
            {asks && (
              <div className="space-y-1.5 border-t pt-4">
                <Label className="text-xs">{t('import.source')}</Label>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Select value={from} onValueChange={setFrom}>
                    <SelectTrigger className="w-full" aria-label={t('import.source')} aria-describedby={`${sourceId}-help`}><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value={SKIP}>{t('import.leaveEmpty')}</SelectItem>
                      <SelectItem value={ONE}>{t('import.sourceOne')}</SelectItem>
                      {table.columns.map((column) => <SelectItem key={column} value={column}>{column}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  {from === ONE && <Input aria-label={t('import.sourceOne')} value={origin} maxLength={FACT_LIMITS.value} placeholder={t('import.sourcePlaceholder')} onChange={(event) => setOrigin(event.target.value)} />}
                </div>
                <p id={`${sourceId}-help`} className="text-muted-foreground text-xs">{t('import.sourceHelp')}</p>
              </div>
            )}
            <p className="text-muted-foreground text-sm">
              {saved.length > 0 && `${t('import.partial', { n: saved.length })} `}
              {t('import.ready', { n: plan?.items.length ?? 0 })}
              {!!plan?.skipped && ` ${t('import.skipped', { n: plan.skipped })}`}
            </p>
            <div role="status">
              {left.length > 0 && <ul className="space-y-1 rounded-lg border p-3 text-sm">
                {left.map((line) => <li key={line} className="flex gap-2">
                  <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 [overflow-wrap:anywhere]">{line}</span>
                </li>)}
              </ul>}
            </div>
          </div>
        )}
        <DialogFooter>
          {table ? (
            <>
              <Button variant="ghost" disabled={busy} onClick={() => setTable(null)}>
                {t('import.back')}
              </Button>
              <Button disabled={busy || !plan?.items.length} onClick={() => void run()}>
                {t(counted('import.run', plan?.items.length ?? 0), { n: plan?.items.length ?? 0 })}
              </Button>
            </>
          ) : (
            <Button disabled={!text.trim()} onClick={() => load(text)}>
              {t('import.next')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
