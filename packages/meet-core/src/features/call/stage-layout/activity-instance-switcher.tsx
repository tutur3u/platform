'use client';

import { Check, ChevronDown, Plus } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { type FormEvent, useState } from 'react';
import {
  useActivityInstance,
  usesGenericInstanceSwitcher,
} from './use-activity-instance';

/**
 * Compact header switcher for persisted activity instances: shows the active
 * instance for the workspace + meeting series, lets managers switch to an
 * existing instance, or start a fresh one.
 */
export function ActivityInstanceSwitcher({
  meetingId,
  accountId,
  activityId,
  activityLabel,
  canManage,
  enabled,
}: {
  meetingId: string;
  accountId: string;
  activityId: string;
  activityLabel: string;
  canManage: boolean;
  enabled: boolean;
}) {
  const t = useTranslations('meet.call.activity_instances');
  const [open, setOpen] = useState(false);
  const [freshTitle, setFreshTitle] = useState('');
  const eligible = enabled && usesGenericInstanceSwitcher(activityId);
  const state = useActivityInstance({
    meetingId,
    accountId,
    activityId,
    activityLabel,
    canManage,
    enabled: eligible,
  });

  if (!eligible || (!state.active && !state.canManage)) return null;

  const submitFresh = (event: FormEvent) => {
    event.preventDefault();
    state.startFresh(freshTitle.trim() || undefined);
    setFreshTitle('');
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-label={t('switcher_label', { activity: activityLabel })}
          // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
          className="h-7 max-w-44 gap-1 rounded-full px-2 text-muted-foreground text-xs hover:text-foreground"
        >
          <span className="truncate">
            {state.active?.title ?? activityLabel}
          </span>
          <ChevronDown aria-hidden="true" className="size-3.5 shrink-0" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 space-y-2.5 p-2.5">
        <div className="flex items-center justify-between gap-2 px-1">
          <p className="font-medium text-xs">{t('list_title')}</p>
          {state.instances.length > 0 && (
            <span className="text-muted-foreground text-xs tabular-nums">
              {state.instances.length}
            </span>
          )}
        </div>
        {state.instances.length > 0 ? (
          <ul className="max-h-48 space-y-0.5 overflow-y-auto">
            {state.instances.map((item) => {
              const current = item.id === state.active?.id;
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    disabled={state.pending || (!state.canManage && !current)}
                    onClick={() => {
                      if (!current && state.canManage) state.switchTo(item.id);
                      setOpen(false);
                    }}
                    className={cn(
                      'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors',
                      current
                        ? 'bg-accent font-medium text-foreground'
                        : 'text-foreground hover:bg-accent/60 disabled:opacity-60'
                    )}
                  >
                    <span className="min-w-0 flex-1 truncate">
                      {item.title}
                    </span>
                    {current && (
                      <Check
                        aria-hidden="true"
                        className="size-3.5 shrink-0 text-foreground"
                      />
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="px-1 text-muted-foreground text-xs">{t('empty')}</p>
        )}
        {state.canManage && (
          <form
            onSubmit={submitFresh}
            className="flex items-center gap-1.5 border-border border-t pt-2"
          >
            <Input
              value={freshTitle}
              maxLength={120}
              aria-label={t('new_name_label')}
              placeholder={t('new_name_placeholder')}
              // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
              className="h-8 text-xs"
              onChange={(event) => setFreshTitle(event.target.value)}
            />
            <Button
              type="submit"
              size="sm"
              // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
              className="h-8 shrink-0 gap-1 rounded-lg px-2.5 text-xs"
              disabled={state.pending}
            >
              <Plus aria-hidden="true" className="size-3.5" />
              {t('start_fresh')}
            </Button>
          </form>
        )}
      </PopoverContent>
    </Popover>
  );
}
