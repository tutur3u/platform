'use client';

import { TriangleAlert } from '@tuturuuu/icons';
import { Alert, AlertDescription } from '@tuturuuu/ui/alert';
import { RadioGroup, RadioGroupItem } from '@tuturuuu/ui/radio-group';
import { wikiVisibilityIcons } from '@tuturuuu/ui/wiki/wiki-visibility-badge';
import { cn } from '@tuturuuu/utils/format';
import {
  type WikiSpaceVisibility,
  wikiSpaceVisibilities,
} from '@tuturuuu/wiki-core/source';
import { useTranslations } from 'next-intl';

export function WikiVisibilityField({
  value,
  onChange,
  disabled,
  allowPublic = false,
  idPrefix,
}: {
  value: WikiSpaceVisibility;
  onChange: (value: WikiSpaceVisibility) => void;
  disabled?: boolean;
  allowPublic?: boolean;
  idPrefix: string;
}) {
  const t = useTranslations('wiki.visibility');
  return (
    <div className="space-y-3">
      <RadioGroup
        aria-label={t('label')}
        className="gap-2"
        disabled={disabled}
        onValueChange={(next) => onChange(next as WikiSpaceVisibility)}
        value={value}
      >
        {wikiSpaceVisibilities
          .filter(
            (option) => option !== 'public' || allowPublic || value === option
          )
          .map((option) => {
            const Icon = wikiVisibilityIcons[option];
            const id = `${idPrefix}-${option}`;
            return (
              <label
                className={cn(
                  'flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors hover:bg-accent',
                  value === option && 'border-primary bg-accent'
                )}
                htmlFor={id}
                key={option}
              >
                <RadioGroupItem className="mt-0.5" id={id} value={option} />
                <Icon
                  aria-hidden
                  className={cn(
                    'mt-0.5 size-4 shrink-0 text-muted-foreground',
                    option === 'authenticated' && 'text-warning'
                  )}
                />
                <span className="min-w-0 space-y-0.5">
                  <span className="block font-medium text-sm">{t(option)}</span>
                  <span className="block text-muted-foreground text-xs">
                    {t(`${option}_description`)}
                  </span>
                </span>
              </label>
            );
          })}
      </RadioGroup>
      {value === 'authenticated' && (
        <Alert variant="warning">
          <TriangleAlert aria-hidden />
          <AlertDescription>{t('authenticated_warning')}</AlertDescription>
        </Alert>
      )}
    </div>
  );
}
