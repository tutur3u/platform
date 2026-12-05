'use client';

import { CalendarIcon } from '@tuturuuu/icons';
import { cn } from '@tuturuuu/utils/format';
import { enUS, vi } from 'date-fns/locale';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button } from '../../button';
import { Calendar } from '../../calendar';
import { Popover, PopoverContent, PopoverTrigger } from '../../popover';
import { expiryDayBounds } from './share-grant-helpers';

interface ShareExpiryFieldProps {
  id?: string;
  value: Date | undefined;
  onChange: (day: Date | undefined) => void;
  /** Offers "No expiry"; only the internal workspace may hold open grants. */
  allowClear: boolean;
  /** Accessible name when no visible label is associated. */
  ariaLabel?: string;
  ariaDescribedBy?: string;
  invalid?: boolean;
  disabled?: boolean;
}

/** A field-shaped date button that picks the last day of access. */
export function ShareExpiryField({
  id,
  value,
  onChange,
  allowClear,
  ariaLabel,
  ariaDescribedBy,
  invalid,
  disabled,
}: ShareExpiryFieldProps) {
  const t = useTranslations('share-with-workspace');
  const format = useFormatter();
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const { first, last } = expiryDayBounds();

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          data-sorbet-shape="field"
          aria-label={ariaLabel}
          aria-invalid={invalid || undefined}
          aria-describedby={ariaDescribedBy}
          disabled={disabled}
          className="w-full justify-start"
        >
          <CalendarIcon className="size-4 shrink-0" />
          <span
            className={cn(
              'truncate font-normal',
              !value && 'text-muted-foreground'
            )}
          >
            {value
              ? format.dateTime(value, { dateStyle: 'medium' })
              : allowClear
                ? t('no_expiry')
                : t('expiry_placeholder')}
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="start">
        <Calendar
          mode="single"
          selected={value}
          onSelect={(day) => {
            onChange(day);
            setOpen(false);
          }}
          fromDate={first}
          toDate={last}
          disabled={[{ before: first }, { after: last }]}
          locale={locale.startsWith('vi') ? vi : enUS}
          initialFocus
        />
        {allowClear && value ? (
          <div className="border-t p-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="w-full"
              onClick={() => {
                onChange(undefined);
                setOpen(false);
              }}
            >
              {t('no_expiry')}
            </Button>
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
