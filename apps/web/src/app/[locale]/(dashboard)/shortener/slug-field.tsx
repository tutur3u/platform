'use client';

import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { useTranslations } from 'next-intl';
import { SHORT_LINK_ORIGIN } from './use-shortener-links';

/** Optional custom slug, shown with the short host so staff see the result. */
export function SlugField({
  id,
  value,
  valid,
  onChange,
}: {
  id: string;
  value: string;
  valid: boolean;
  onChange: (value: string) => void;
}) {
  const t = useTranslations('shortener-manager');
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{t('fields.slug')}</Label>
      <div className="flex items-center gap-2">
        <span className="shrink-0 text-muted-foreground text-sm">
          {SHORT_LINK_ORIGIN.replace('https://', '')}/
        </span>
        <Input
          id={id}
          value={value}
          maxLength={50}
          placeholder={t('placeholders.slug')}
          aria-invalid={!valid}
          aria-describedby={`${id}-hint`}
          onChange={(event) => onChange(event.target.value.toLowerCase())}
        />
      </div>
      <p
        id={`${id}-hint`}
        className={
          valid ? 'text-muted-foreground text-xs' : 'text-destructive text-xs'
        }
      >
        {t('slug_hint')}
      </p>
    </div>
  );
}
