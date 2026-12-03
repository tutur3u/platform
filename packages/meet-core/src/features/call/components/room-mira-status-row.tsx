'use client';

import { Badge } from '@tuturuuu/ui/badge';
import { Switch } from '@tuturuuu/ui/switch';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { useId } from 'react';

/**
 * The Mira popover's first row: whether room Mira is on and who turned it
 * on, and this person's own state as a badge, both announced as they change.
 * For the host, the row also holds the switch that turns room Mira on
 * (through its confirmation) or off, described by the reminder that each
 * person still turns Mira on for themselves.
 */
export function RoomMiraStatusRow({
  on,
  label,
  badge,
  host,
}: {
  on: boolean;
  label: string;
  badge?: string;
  host?: { disabled: boolean; onChange: (on: boolean) => void };
}) {
  const t = useTranslations('meet.mira_consent');
  const reminderId = useId();
  const row = (
    <div className="flex min-h-8 items-center gap-2 font-medium">
      <span
        aria-hidden
        className={cn(
          'size-2 shrink-0 rounded-full',
          on ? 'bg-primary' : 'bg-muted-foreground'
        )}
      />
      <span role="status" className="flex min-w-0 flex-1 items-center gap-2">
        <span className="min-w-0 flex-1 break-words">{label}</span>
        {badge && (
          <Badge variant="secondary" className="shrink-0">
            {badge}
          </Badge>
        )}
      </span>
      {host && (
        <span className="flex shrink-0 items-center gap-1.5">
          {/* Visible scope, so it never reads as the personal switch below. */}
          <span aria-hidden className="text-muted-foreground text-xs">
            {t('host_switch_scope')}
          </span>
          <Switch
            aria-label={t('host_switch')}
            aria-describedby={reminderId}
            checked={on}
            disabled={host.disabled}
            onCheckedChange={host.onChange}
          />
        </span>
      )}
    </div>
  );
  if (!host) return row;
  return (
    <section aria-label={t('host_section')}>
      {row}
      <p id={reminderId} className="text-muted-foreground text-xs">
        {t('host_each_person')}
      </p>
    </section>
  );
}
