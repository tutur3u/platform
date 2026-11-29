'use client';

import { Label } from '@tuturuuu/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import { useTranslations } from 'next-intl';
import {
  MANUAL_SOURCE_TYPES,
  type ManualSourceType,
} from './manual-work-draft';

export function ManualTypeSelect({
  id,
  value,
  onChange,
}: {
  id: string;
  value: ManualSourceType;
  onChange: (type: ManualSourceType) => void;
}) {
  const t = useTranslations('documents.citations.manual');
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{t('type')}</Label>
      <Select
        value={value}
        onValueChange={(next) => onChange(next as ManualSourceType)}
      >
        <SelectTrigger id={id}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {MANUAL_SOURCE_TYPES.map((type) => (
            <SelectItem key={type} value={type}>
              {t(`types.${type}`)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
