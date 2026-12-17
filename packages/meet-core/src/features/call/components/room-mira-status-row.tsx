'use client';

import { Badge } from '@tuturuuu/ui/badge';
import { Switch } from '@tuturuuu/ui/switch';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { useId } from 'react';
import { MiraAvatar } from './mira-profile';

/**
 * The Mira popover's header: the Mira mark, "Mira in this room", one status
 * line (who turned it on, while it is on) and this person's own state as a badge,
 * announced as they change. For the host, the row also holds the switch that
 * turns room Mira on (through its confirmation) or off; the switch is
 * described by the reminder that each person still turns Mira on for
 * themselves.
 */
export function RoomMiraStatusRow({
  on,
  label,
  badge,
  host,
}: {
  on: boolean;
  /** Who turned room Mira on, or that Mira is off for Meet altogether. */
  label?: string;
  badge?: string;
  host?: { disabled: boolean; onChange: (on: boolean) => void };
}) {
  const t = useTranslations('meet.mira_consent');
  const reminderId = useId();
  const row = (
    <div className="flex min-w-0 items-center gap-3">
      <span className="relative inline-flex shrink-0">
        <MiraAvatar size={32} />
        <span
          aria-hidden
          className={cn(
            '-right-0.5 -bottom-0.5 absolute size-2.5 rounded-full ring-2 ring-popover',
            on ? 'bg-primary' : 'bg-muted-foreground'
          )}
        />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-medium">{t('host_switch')}</span>
        {/* Only the changing state line is live, not the static title. */}
        <span
          role="status"
          className="flex min-w-0 items-center gap-1.5 text-muted-foreground text-xs empty:hidden"
        >
          {label && <span className="min-w-0 truncate">{label}</span>}
          {badge && (
            <Badge variant="secondary" className="shrink-0">
              {badge}
            </Badge>
          )}
        </span>
      </span>
      {host && (
        <Switch
          aria-label={t('host_switch')}
          aria-describedby={reminderId}
          checked={on}
          disabled={host.disabled}
          onCheckedChange={host.onChange}
        />
      )}
    </div>
  );
  if (!host) return row;
  return (
    <section aria-label={t('host_section')}>
      {row}
      <p id={reminderId} className="sr-only">
        {t('host_each_person')}
      </p>
    </section>
  );
}
