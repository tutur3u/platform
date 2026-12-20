'use client';
import { useReportTranslation } from './report-translation';
import { Calendar, EyeOff, Lock } from '@tuturuuu/icons';
import { format, parseISO } from 'date-fns';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { Button } from '../../button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../../dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../select';
import { Switch } from '../../switch';
import { DateRangePicker } from '../shared/date-range-picker';
import { FinancePageHeader } from '../shared/finance-page';
import { type Period, type Preset, presets, validPeriod } from './period';

export function ReportControls({
  range,
  preset,
  label,
  canConfidential,
  confidential,
  hidden,
  toggleHidden,
}: {
  range: Period;
  preset: Preset;
  label: string;
  canConfidential: boolean;
  confidential: boolean;
  hidden: boolean;
  toggleHidden: () => void;
}) {
  const t = useTranslations('finance-overview');
  const r = useReportTranslation();
  const router = useRouter(),
    path = usePathname(),
    params = useSearchParams();
  const [pending, startTransition] = useTransition();
  const [custom, open] = useState(false);
  const [draft, setDraft] = useState(range);
  function update(changes: Record<string, string | null>) {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(changes)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    startTransition(() =>
      router.replace(path + '?' + next.toString(), { scroll: false })
    );
  }
  const setDate = (key: keyof Period) => (date?: Date) =>
    setDraft((d) => ({ ...d, [key]: date ? format(date, 'yyyy-MM-dd') : '' }));
  return (
    <FinancePageHeader
      title={t('overview')}
      description={label}
      actions={
        <div className="flex flex-wrap items-center gap-3 text-sm">
          {canConfidential && (
            <label
              className="flex min-h-11 items-center gap-2"
              title={t('confidential-mode-tooltip')}
            >
              <Lock className="size-4" />
              {r('confidential')}
              <Switch
                checked={confidential}
                disabled={pending}
                aria-label={t('include-confidential')}
                onCheckedChange={(v) =>
                  update({ includeConfidential: String(v) })
                }
              />
            </label>
          )}
          <label className="flex min-h-11 items-center gap-2">
            <EyeOff className="size-4" />
            {r('hide')}
            <Switch
              aria-label={r('hide')}
              checked={hidden}
              onCheckedChange={toggleHidden}
            />
          </label>
          <Select
            value={preset === 'custom' ? '' : preset}
            disabled={pending}
            onValueChange={(key) => {
              if (key === 'custom') {
                setDraft(range);
                open(true);
              } else
                update({
                  period: key,
                  startDate: null,
                  endDate: null,
                  view: null,
                });
            }}
          >
            <SelectTrigger
              aria-label={t('date_range')}
              className="min-h-11 w-auto"
            >
              <Calendar className="size-4" />
              <SelectValue
                placeholder={
                  preset === 'custom' ? r('custom') : t('date_range')
                }
              />
            </SelectTrigger>
            <SelectContent>
              {presets.map((key) => (
                <SelectItem key={key} value={key}>
                  {r(key)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Dialog open={custom} onOpenChange={open}>
            <DialogContent className="sm:max-w-sm">
              <DialogHeader>
                <DialogTitle>{t('date_range')}</DialogTitle>
              </DialogHeader>
              <div className="grid gap-3">
                <DateRangePicker
                  className="contents"
                  startLabel={t('select_start_date')}
                  endLabel={t('select_end_date')}
                  startDate={
                    draft.startDate ? parseISO(draft.startDate) : undefined
                  }
                  endDate={draft.endDate ? parseISO(draft.endDate) : undefined}
                  setStartDate={setDate('startDate')}
                  setEndDate={setDate('endDate')}
                />
              </div>
              {!validPeriod(draft) && <p role="alert">{r('range-error')}</p>}
              <Button
                disabled={!validPeriod(draft) || pending}
                onClick={() => {
                  update({ ...draft, period: null, view: 'date' });
                  open(false);
                }}
              >
                {t('apply_filter')}
              </Button>
            </DialogContent>
          </Dialog>
        </div>
      }
    />
  );
}
