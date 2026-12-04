'use client';

import { Check, ChevronDown, Plus } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { Badge } from '@tuturuuu/ui/badge';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { type FormEvent, useState } from 'react';
import {
  useActivityInstance,
  usesGenericInstanceSwitcher,
} from './use-activity-instance';

/**
 * Compact header switcher for persisted activity instances: shows the instance
 * the room is on for the workspace + meeting series, lets managers switch to
 * an existing instance, or start a fresh empty one. Flashcards name their
 * instances decks and show how many cards each holds.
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

  const deck = state.kind === 'live-flashcards';
  const activeTitle = state.active?.title ?? activityLabel;
  const freshInputId = `activity-instance-new-${activityId}`;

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
          aria-label={
            deck
              ? t('deck_switcher_label', { title: activeTitle })
              : t('switcher_label', { activity: activityLabel })
          }
          // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
          className="h-7 max-w-52 gap-1 rounded-full px-2 text-muted-foreground text-xs hover:text-foreground"
        >
          <span className="truncate">
            {deck ? t('deck_trigger', { title: activeTitle }) : activeTitle}
          </span>
          <ChevronDown aria-hidden="true" className="size-3.5 shrink-0" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 space-y-2.5 p-2.5">
        <div className="flex items-center justify-between gap-2 px-1">
          <p className="font-medium text-xs">
            {t(deck ? 'deck_list_title' : 'list_title')}
          </p>
          {state.instances.length > 0 && (
            <span className="text-muted-foreground text-xs tabular-nums">
              {state.instances.length}
            </span>
          )}
        </div>
        {state.instances.length > 0 ? (
          <ul className="max-h-56 space-y-0.5 overflow-y-auto">
            {state.instances.map((item) => {
              const current = item.id === state.active?.id;
              const count = deck ? state.itemCount(item) : null;
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    aria-current={current ? 'true' : undefined}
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
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{item.title}</span>
                      {count !== null && (
                        <span className="block font-normal text-muted-foreground tabular-nums">
                          {t('deck_card_count', { count })}
                        </span>
                      )}
                    </span>
                    {current && (
                      <>
                        <Badge variant="secondary">{t('room_showing')}</Badge>
                        <Check
                          aria-hidden="true"
                          className="size-3.5 shrink-0 text-foreground"
                        />
                      </>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="px-1 text-muted-foreground text-xs">
            {t(deck ? 'deck_empty' : 'empty')}
          </p>
        )}
        {state.canManage && (
          <form
            onSubmit={submitFresh}
            className="space-y-1.5 border-border border-t pt-2"
          >
            <Label htmlFor={freshInputId}>
              {t(deck ? 'deck_new_title' : 'new_name_label')}
            </Label>
            <div className="flex items-center gap-1.5">
              <Input
                id={freshInputId}
                value={freshTitle}
                maxLength={120}
                placeholder={t(
                  deck ? 'deck_new_name_placeholder' : 'new_name_placeholder'
                )}
                // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
                className="h-8 min-w-0 flex-1 text-xs"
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
                {t(deck ? 'deck_create' : 'start_fresh')}
              </Button>
            </div>
          </form>
        )}
      </PopoverContent>
    </Popover>
  );
}
