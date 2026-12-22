import { useQueryClient } from '@tanstack/react-query';
import { ArrowRight } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@tuturuuu/ui/dialog';
import { Label } from '@tuturuuu/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';
import { toast } from '@tuturuuu/ui/sonner';
import { Switch } from '@tuturuuu/ui/switch';
import { useId, useState } from 'react';
import { api } from '../api';
import { useI18n } from '../i18n';
import { convertRecord, guessMapping } from '../lib/records';
import type { Collection, StoredRecord } from '../types';

const SKIP = '__skip__';

/** Copies or moves records into another collection, matching fields by a mapping the user can change. */
export function ConvertDialog({
  open,
  onOpenChange,
  source,
  records,
  collections,
  onConverted,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  source: Collection;
  records: StoredRecord[];
  collections: Collection[];
  onConverted: (target: Collection, created: StoredRecord[], moved: boolean) => void;
}) {
  const { t, collectionName, fieldLabel, errorMessage } = useI18n();
  const client = useQueryClient();
  const ids = { target: useId(), move: useId() };
  const targets = collections.filter((item) => item.id !== source.id);
  const [targetId, setTargetId] = useState(targets[0]?.id ?? '');
  const target = targets.find((item) => item.id === targetId);
  const [mapping, setMapping] = useState(() => (target ? guessMapping(source.fields, target.fields) : {}));
  const [move, setMove] = useState(false);
  const [busy, setBusy] = useState(false);

  const choose = (id: string) => {
    setTargetId(id);
    const next = targets.find((item) => item.id === id);
    if (next) setMapping(guessMapping(source.fields, next.fields));
  };

  const run = async () => {
    if (!target) return;
    setBusy(true);
    try {
      const items = records.map((record) => convertRecord(record.data, source.fields, target.fields, mapping));
      const created = await api<StoredRecord[]>(`/api/collections/${target.id}/records/bulk`, { method: 'POST', body: { items } });
      if (move) await api('/api/records/delete', { method: 'POST', body: { ids: records.map((record) => record.id) } });
      await Promise.all([client.invalidateQueries({ queryKey: ['records'] }), client.invalidateQueries({ queryKey: ['collections'] })]);
      onConverted(target, created, move);
      onOpenChange(false);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t('convert.title', { n: records.length })}</DialogTitle>
          <DialogDescription>{t('convert.help')}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor={ids.target}>{t('convert.target')}</Label>
            <Select value={targetId} onValueChange={choose}>
              <SelectTrigger id={ids.target} className="w-full">
                <SelectValue placeholder={t('convert.target')} />
              </SelectTrigger>
              <SelectContent>
                {targets.map((item) => (
                  <SelectItem key={item.id} value={item.id}>
                    {collectionName(item)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {target && (
            <div className="space-y-2">
              <p className="font-medium text-sm">{t('convert.mapping')}</p>
              <div className="space-y-2">
                {target.fields.map((field) => (
                  <div key={field.key} className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
                    <Select
                      value={mapping[field.key] ?? SKIP}
                      onValueChange={(value) => setMapping({ ...mapping, [field.key]: value === SKIP ? null : value })}
                    >
                      <SelectTrigger className="w-full" aria-label={t('convert.sourceFor', { field: fieldLabel(target, field) })}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={SKIP}>{t('import.leaveEmpty')}</SelectItem>
                        {source.fields.map((from) => (
                          <SelectItem key={from.key} value={from.key}>
                            {fieldLabel(source, from)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <ArrowRight className="size-4 text-muted-foreground" aria-hidden="true" />
                    <span className="truncate text-sm">{fieldLabel(target, field)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
          <div className="flex items-center gap-2">
            <Switch id={ids.move} checked={move} onCheckedChange={setMove} />
            <Label htmlFor={ids.move}>{t('convert.move')}</Label>
          </div>
        </div>
        <DialogFooter>
          <Button disabled={!target || busy} onClick={() => void run()}>
            {move ? t('convert.runMove', { n: records.length }) : t('convert.runCopy', { n: records.length })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
