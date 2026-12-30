'use client';

import { useMutationState } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { markingKey } from './use-marking-data';

/** Marks and feedback save by themselves; this says how that is going. */
export function SaveStatus({
  courseId,
  hint,
}: {
  courseId: string;
  hint?: string;
}) {
  const t = useTranslations('teachMarking');
  const statuses = useMutationState({
    filters: { mutationKey: markingKey(courseId) },
    select: (mutation) => mutation.state.status,
  });
  const text = statuses.includes('pending')
    ? t('saving')
    : statuses.at(-1) === 'success'
      ? t('saved')
      : statuses.at(-1) === 'error'
        ? t('not_saved')
        : hint;

  return (
    <p className="min-h-5 text-muted-foreground text-sm" role="status">
      {text}
    </p>
  );
}
