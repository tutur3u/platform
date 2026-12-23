import { ArrowRight, EyeOff, Link2, TextQuote, Undo2 } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@tuturuuu/ui/dialog';
import { Label } from '@tuturuuu/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';
import { toast } from '@tuturuuu/ui/sonner';
import { Switch } from '@tuturuuu/ui/switch';
import { useId, useMemo, useState } from 'react';
import type { ConvertUndo } from '../../data/convert';
import { convertWhole, guessMapping, restField } from '../../domain/convert-record';
import { api } from '../api';
import { useI18n } from '../i18n';
import { recordDrafts } from '../lib/record-drafts';
import { useInvalidate } from '../queries';
import type { Collection, StoredRecord } from '../types';

const SKIP = '__skip__';

/**
 * Copies or moves records into another collection, matching fields by a mapping the user can change.
 * It says beforehand where every other value goes; the server then does it all at once.
 */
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
  onConverted: (target: Collection, created: StoredRecord[], moved: boolean, undo: ConvertUndo) => void;
}) {
  const { t, collectionName, fieldLabel, errorMessage } = useI18n();
  const invalidate = useInvalidate();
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

  const plan = useMemo(() => {
    const keys = { written: new Set<string>(), hidden: new Set<string>(), links: new Set<string>() };
    const leaving = new Set(move ? records.map((record) => record.id) : []);
    if (target) for (const record of records) {
      const whole = convertWhole(record.data, source.fields, target.fields, mapping, { leaving });
      for (const key of whole.written) keys.written.add(key);
      for (const { field } of whole.links) keys.links.add(field.key);
      for (const { key } of source.fields) if (whole.hidden.includes(key)) keys.hidden.add(key);
    }
    return keys;
  }, [target, records, source, mapping, move]);
  const names = (keys: Set<string>) => source.fields.filter((field) => keys.has(field.key)).map((field) => fieldLabel(source, field)).join(', ');
  const rest = target && restField(target.fields);
  // Typed text belongs to the original, so it has to be saved before that goes away.
  const unsaved = move && records.some((record) => Object.keys(recordDrafts.get(record.id).values).length > 0);

  const run = async () => {
    if (!target) return;
    setBusy(true);
    try {
      const { records: created, undo } = await api<{ records: StoredRecord[]; undo: ConvertUndo }>(`/api/collections/${target.id}/convert`, { method: 'POST', body: {
        ids: records.map((record) => record.id), mapping, move,
        labels: Object.fromEntries(source.fields.map((field) => [field.key, fieldLabel(source, field)])),
      } });
      await invalidate();
      onConverted(target, created, move, undo);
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
          {(plan.written.size > 0 || plan.links.size > 0 || plan.hidden.size > 0 || move) && (
            <ul className="space-y-1.5 text-muted-foreground text-sm [&_svg]:mt-0.5 [&_svg]:size-4 [&_svg]:shrink-0" aria-live="polite">
              {plan.written.size > 0 && rest && <li className="flex gap-2"><TextQuote aria-hidden="true" />{t('convert.written', { field: fieldLabel(target!, rest), names: names(plan.written) })}</li>}
              {plan.links.size > 0 && <li className="flex gap-2"><Link2 aria-hidden="true" />{t('convert.links', { names: names(plan.links) })}</li>}
              {plan.hidden.size > 0 && <li className="flex gap-2"><EyeOff aria-hidden="true" />{t('convert.hidden', { names: names(plan.hidden) })}</li>}
              {move && <li className="flex gap-2"><Undo2 aria-hidden="true" />{t(unsaved ? 'convert.unsaved' : 'convert.moveHint', { name: collectionName(source) })}</li>}
            </ul>
          )}
        </div>
        <DialogFooter>
          <Button disabled={!target || busy || unsaved} onClick={() => void run()}>
            {move ? t('convert.runMove', { n: records.length }) : t('convert.runCopy', { n: records.length })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
