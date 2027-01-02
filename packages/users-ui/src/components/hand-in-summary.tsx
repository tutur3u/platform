'use client';

import {
  HAND_IN_FILE_KINDS,
  HandInSchema,
} from '@tuturuuu/users-core/lib/homework-hand-in';
import { useTranslations } from 'next-intl';

export const FILE_TYPE_NAMES: Record<string, string> = {
  'image/jpeg': 'JPG',
  'image/png': 'PNG',
  'video/mp4': 'MP4',
  'video/quicktime': 'MOV',
};

/** In words, what families hand in for one homework question. */
export function HandInSummary({ handIn }: { handIn: unknown }) {
  const t = useTranslations('homework_hand_in');
  const asked = HandInSchema.safeParse(handIn).data;
  if (!asked) return null;
  const parts = HAND_IN_FILE_KINDS.flatMap((kind) => {
    const files = asked[kind];
    if (!files) return [];
    const { max, min } = files;
    const count =
      min === 0
        ? t('up_to', { max })
        : min === max
          ? `${max}`
          : t('range', { max, min });
    const limits = [
      'minutes' in files && t('minutes', { minutes: files.minutes }),
      'types' in files &&
        files.types &&
        files.types.map((type) => FILE_TYPE_NAMES[type]).join(', '),
    ].filter(Boolean);
    return `${t(`count.${kind}`, { count })}${limits.length > 0 ? ` (${limits.join(', ')})` : ''}`;
  });
  if (asked.text) {
    parts.push(t(asked.text.required ? 'text_required' : 'text_optional'));
  }
  return (
    <p className="text-muted-foreground text-sm">
      {t('asks', { list: parts.join('; ') })}
    </p>
  );
}
