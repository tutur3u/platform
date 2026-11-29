'use client';

import { useTranslations } from 'next-intl';
import type { SheetsCellDisplay } from './workbook-types';

export function SheetsCellValue({ value }: { value: SheetsCellDisplay }) {
  const t = useTranslations('office_sheets');
  if (value.kind === 'value') return value.text;

  const description =
    value.text === '#CIRC!' ? t('circular_reference') : undefined;
  return (
    <span
      aria-label={description}
      className="text-destructive"
      title={description}
    >
      {value.text}
    </span>
  );
}
