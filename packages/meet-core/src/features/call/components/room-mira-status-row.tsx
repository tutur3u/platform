'use client';

import { Badge } from '@tuturuuu/ui/badge';
import { Switch } from '@tuturuuu/ui/switch';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';

/**
 * The Mira popover's first row: whether room Mira is on and who turned it
 * on, this person's own state as a badge, and for the host the switch that
 * turns room Mira on (through its confirmation) or off for everyone.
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
  return (
    <div className="flex min-h-8 items-center gap-2 font-medium">
      <span
        aria-hidden
        className={cn(
          'size-2 shrink-0 rounded-full',
          on ? 'bg-primary' : 'bg-muted-foreground'
        )}
      />
      <span role="status" className="min-w-0 flex-1 break-words">
        {label}
      </span>
      {badge && (
        <Badge variant="secondary" className="shrink-0">
          {badge}
        </Badge>
      )}
      {host && (
        <section
          aria-label={t('host_section')}
          className="flex shrink-0 items-center gap-1.5"
        >
          {/* Visible scope, so it never reads as the personal switch below. */}
          <span aria-hidden className="text-muted-foreground text-xs">
            {t('host_switch_scope')}
          </span>
          <Switch
            aria-label={t('host_switch')}
            checked={on}
            disabled={host.disabled}
            onCheckedChange={host.onChange}
          />
        </section>
      )}
    </div>
  );
}
