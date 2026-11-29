'use client';

import { useFormField } from '@tuturuuu/ui/form';
import { useTranslations } from 'next-intl';

/** Form error whose message is an `errors.*` key. */
export function LocalizedFormMessage() {
  const t = useTranslations('meet-event-rooms.errors');
  const { error, formMessageId } = useFormField();
  if (!error?.message) return null;
  return (
    <p id={formMessageId} className="font-medium text-destructive text-sm">
      {t.has(error.message) ? t(error.message) : t('invalid')}
    </p>
  );
}
