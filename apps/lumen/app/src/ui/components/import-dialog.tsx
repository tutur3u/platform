import { FileUp } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@tuturuuu/ui/dialog';
import { Label } from '@tuturuuu/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';
import { toast } from '@tuturuuu/ui/sonner';
import { Textarea } from '@tuturuuu/ui/textarea';
import { useId, useMemo, useState } from 'react';
import { useI18n } from '../i18n';
import { type ParsedTable, parseImport } from '../lib/import-parse';
import { convertRecord, guessMapping } from '../lib/records';
import { api } from '../api';
import { useInvalidate } from '../queries';
import type { Collection, Field, StoredRecord } from '../types';

const SKIP = '__skip__';
const CHUNK = 1_000;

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
  const { t, fieldLabel, errorMessage } = useI18n();
  const fileId = useId();
  const pasteId = useId();
  const invalidate = useInvalidate();
  const [table, setTable] = useState<ParsedTable | null>(null);
  const [mapping, setMapping] = useState<Record<string, string | null>>({});
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);

  const load = (content: string, name?: string) => {
    try {
      const parsed = parseImport(content, name);
      if (!parsed.rows.length) throw new Error('empty');
      const columns: Field[] = parsed.columns.map((column) => ({ key: column, label: column, type: 'text' }));
      setTable(parsed);
      setMapping(guessMapping(columns, collection.fields));
    } catch {
      toast.error(t('import.unreadable'));
    }
  };

  const columns: Field[] = useMemo(() => (table?.columns ?? []).map((column) => ({ key: column, label: column, type: 'longtext' })), [table]);
  const converted = useMemo(
    () => (table ? table.rows.map((row) => convertRecord(row, columns, collection.fields, mapping, { relationText: true })) : []),
    [table, columns, collection.fields, mapping]
  );
  const title = collection.fields[0];
  // A record needs its first field; rows without it are left out.
  const usable = converted.filter((data) => !title || title.type === 'boolean' || (data[title.key] !== null && data[title.key] !== ''));

  const run = async () => {
    setBusy(true);
    const created: StoredRecord[] = [];
    let unresolved = 0;
    const relations = collection.fields.some((field) => field.type === 'relation' && mapping[field.key]);
    try {
      for (let start = 0; start < usable.length; start += CHUNK) {
        const items = usable.slice(start, start + CHUNK);
        if (relations) {
          // Titles in relation columns are matched to records of the target collection.
          const result = await api<{ records: StoredRecord[]; unresolved: unknown[] }>(
            `/api/collections/${collection.id}/records/bulk`,
            { method: 'POST', body: { items, source: 'import', resolveRelations: true } }
          );
          created.push(...result.records);
          unresolved += result.unresolved.length;
        } else {
          created.push(
            ...(await api<StoredRecord[]>(`/api/collections/${collection.id}/records/bulk`, {
              method: 'POST',
              body: { items, source: 'import' },
            }))
          );
        }
      }
      void invalidate();
      onImported(created);
      const notes = [
        usable.length < converted.length ? t('import.skipped', { n: converted.length - usable.length }) : '',
        unresolved ? t('import.unresolved', { n: unresolved }) : '',
      ].filter(Boolean);
      (unresolved ? toast.warning : toast.success)(t('import.done', { n: created.length }), {
        description: notes.length ? notes.join(' ') : undefined,
      });
      setTable(null);
      setText('');
      onOpenChange(false);
    } catch (error) {
      if (created.length) void invalidate();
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
            <p className="text-muted-foreground text-sm">
              {t('import.ready', { n: usable.length })}
              {usable.length < converted.length && ` ${t('import.skipped', { n: converted.length - usable.length })}`}
            </p>
          </div>
        )}
        <DialogFooter>
          {table ? (
            <>
              <Button variant="ghost" onClick={() => setTable(null)}>
                {t('import.back')}
              </Button>
              <Button disabled={busy || !usable.length} onClick={() => void run()}>
                {t('import.run', { n: usable.length })}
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
