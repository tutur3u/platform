import { useQuery } from '@tanstack/react-query';
import { Upload } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@tuturuuu/ui/dialog';
import { Label } from '@tuturuuu/ui/label';
import { useEffect, useId, useState } from 'react';
import type { ImportPreview } from '../../domain/data-transfer';
import { useI18n } from '../i18n';
import { counted } from '../lib/counted';
import { collectionsQuery } from '../queries';

/** A chosen export and what importing it would do. */
export interface Transfer extends ImportPreview { content: string }

/** Says where every collection of an export goes, and asks about records that are here already. */
export function TransferPreview({ file, busy, close, run }: { file?: Transfer; busy: boolean; close: () => void; run: (content: string, same: 'skip' | 'add') => void }) {
  const { t, language, collectionName, fieldLabel } = useI18n();
  const id = useId();
  const collections = useQuery(collectionsQuery).data ?? [];
  const [again, setAgain] = useState(false);
  useEffect(() => setAgain(false), [file]);
  const number = (value: number) => value.toLocaleString(language);
  const many = (value: number) => t(counted('records.count', value), { n: number(value) });
  const find = (wanted?: string) => collections.find((item) => item.id === wanted);
  const nameOf = (wanted: string) => { const collection = find(wanted); return collection ? collectionName(collection) : ''; };

  const part = (name: string) => (name === 'facts' ? t('transfer.part.facts') : name === 'files' ? t('transfer.part.files') : `“${name}”`);

  const lines = (again && file?.again) || file?.collections || [];
  const same = file?.collections.reduce((total, line) => total + line.same, 0) ?? 0;
  const records = lines.reduce((total, line) => total + line.records - line.same, 0);
  const shown = lines.filter((line) => !line.into || line.records > 0 || line.added.length > 0);
  const nothing = !records && !shown.some((line) => !line.into || line.added.length);

  return (
    <Dialog open={Boolean(file)} onOpenChange={(open) => !open && !busy && close()}>
      <DialogContent className="flex max-h-[85dvh] flex-col sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('transfer.title')}</DialogTitle>
          <DialogDescription>{t('transfer.help')}</DialogDescription>
        </DialogHeader>
        {shown.length > 0 && <ul className="min-h-0 divide-y overflow-y-auto rounded-lg border text-sm">
          {shown.map((line, index) => {
            const into = find(line.into);
            const left = line.records - line.same;
            const from = line.because && find(line.because.from);
            return (
              <li key={index} className="space-y-0.5 px-3 py-2">
                <p className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{into ? collectionName(into) : line.name}</span>
                  <span className="text-muted-foreground">{line.into && !left ? t('transfer.here') : line.into ? many(left) : t('transfer.new', { records: many(left) })}</span>
                </p>
                {line.added.length > 0 && <p className="text-muted-foreground">{t('transfer.fields', { fields: line.added.map((field) => into ? fieldLabel(into, field) : field.label).join(', ') })}</p>}
                {line.facts && <p className="[overflow-wrap:anywhere]">{t('transfer.facts', {
                  n: number(line.facts.reduce((total, { count }) => total + count, 0)),
                  records: line.facts.map(({ record, count }) => `${record || t('records.untitled')} (${number(count)})`).join(', '),
                })}</p>}
                {line.twin && <p>{line.twin.same ? t('transfer.twinSame', { name: line.twin.name, n: number(line.twin.same) }) : t('transfer.twin', { name: line.twin.name })}</p>}
                {line.because && <p>{line.because.field
                  ? t('transfer.differs', { name: nameOf(line.because.from), field: from ? fieldLabel(from, line.because.field) : line.because.field.label })
                  : t('transfer.refused', { name: nameOf(line.because.from) })}</p>}
              </li>
            );
          })}
        </ul>}
        <div role="status" className="space-y-2 text-sm">
          {same > 0 && <p>{t(counted('transfer.same', same), { n: number(same) })}</p>}
          {nothing && !shown.some((line) => line.facts) && <p>{t('transfer.nothing')}</p>}
          {!again && file?.links !== undefined && <p>{t('transfer.links', { n: number(file.links) })}</p>}
          {file?.unread && <p className="[overflow-wrap:anywhere]">{t('transfer.unread', { parts: file.unread.map(part).join(', ') })}</p>}
        </div>
        {same > 0 && <div className="flex items-center gap-2">
          <Checkbox id={id} checked={again} disabled={busy} onCheckedChange={(checked) => setAgain(checked === true)} />
          <Label htmlFor={id}>{t(counted('transfer.again', same))}</Label>
        </div>}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={close}>{t('app.cancel')}</Button>
          <Button disabled={busy || nothing} onClick={() => file && run(file.content, again ? 'add' : 'skip')}>
            <Upload aria-hidden="true" />{t(counted('import.run', records), { n: number(records) })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
