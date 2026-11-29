'use client';

import { Checkbox } from '@tuturuuu/ui/checkbox';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { useTranslations } from 'next-intl';
import type { ManualWorkDraft } from './manual-work-draft';

type DatePart = 'year' | 'month' | 'day';

/** Issued date parts, or an explicit "no date". */
export function ManualDateFields({
  id,
  draft,
  invalid,
  onPart,
  onNoDate,
}: {
  id: string;
  draft: Pick<ManualWorkDraft, DatePart | 'noDate'>;
  invalid: boolean;
  onPart: (part: DatePart, value: string) => void;
  onNoDate: (noDate: boolean) => void;
}) {
  const t = useTranslations('documents.citations.manual');
  return (
    <fieldset
      className="flex flex-col gap-2"
      aria-invalid={invalid || undefined}
    >
      <legend className="mb-1.5 font-medium text-sm">{t('date')}</legend>
      <div className="grid grid-cols-3 gap-2">
        {(['year', 'month', 'day'] as const).map((part) => (
          <Input
            key={part}
            inputMode="numeric"
            maxLength={part === 'year' ? 4 : 2}
            aria-label={t(part)}
            placeholder={t(part)}
            disabled={draft.noDate}
            value={draft[part]}
            onChange={(event) => onPart(part, event.target.value)}
          />
        ))}
      </div>
      <div className="flex items-center gap-2">
        <Checkbox
          id={id}
          checked={draft.noDate}
          onCheckedChange={(checked) => onNoDate(checked === true)}
        />
        <Label htmlFor={id}>{t('no_date')}</Label>
      </div>
    </fieldset>
  );
}
