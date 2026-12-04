'use client';

import { ChevronDown, Plus } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { useTranslations } from 'next-intl';
import type { MeetActivityInstance } from '@tuturuuu/internal-api/meet-call';
import { type FormEvent, type ReactNode, useState } from 'react';
import {
  deckProgress,
  progressSummary,
  progressTotals,
} from '../tools/live-activities/flashcards/deck-model';
import { ArchiveInstanceDialog } from './archive-instance-dialog';
import { ActivityInstanceRow } from './activity-instance-row';
import { ArchivedInstanceList } from './archived-instance-list';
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
  renderArchive,
}: {
  meetingId: string;
  accountId: string;
  activityId: string;
  activityLabel: string;
  canManage: boolean;
  enabled: boolean;
  /**
   * Replaces the built-in archived list, for an archive surface that lists
   * and restores archived instances itself. Archived decks keep their data.
   */
  renderArchive?: (
    archived: MeetActivityInstance[],
    restore: (instanceId: string) => void
  ) => ReactNode;
}) {
  const t = useTranslations('meet.call.activity_instances');
  const [open, setOpen] = useState(false);
  const [freshTitle, setFreshTitle] = useState('');
  const [archiving, setArchiving] = useState<MeetActivityInstance | null>(null);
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
  /** Room progress: live for the room's deck, else as last saved on it. */
  const progressLabel = (item: MeetActivityInstance, current: boolean) => {
    const summary = progressSummary(
      current && state.room.host
        ? progressTotals(
            state.room.host.flashcards.progress,
            state.room.snapshot.flashcards.cards.length
          )
        : deckProgress(item.metadata)
    );
    return summary
      ? t('deck_progress', {
          people: summary.participants,
          percent: summary.percent,
        })
      : null;
  };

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
      <PopoverContent align="end" className="w-80 space-y-2.5 p-2.5">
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
          <ul className="max-h-72 space-y-0.5 overflow-y-auto">
            {state.instances.map((item, index) => {
              const current = item.id === state.active?.id;
              return (
                <li key={item.id}>
                  <ActivityInstanceRow
                    item={item}
                    current={current}
                    deck={deck}
                    count={deck ? state.itemCount(item) : null}
                    progress={deck ? progressLabel(item, current) : null}
                    canManage={state.canManage}
                    disabled={state.pending}
                    actions={{
                      switchTo: () => {
                        if (!current && state.canManage)
                          state.switchTo(item.id);
                        setOpen(false);
                      },
                      rename: (title) => state.rename(item.id, title),
                      duplicate: () => {
                        state.duplicate(item.id);
                        setOpen(false);
                      },
                      moveUp:
                        index > 0 ? () => state.move(item.id, -1) : undefined,
                      moveDown:
                        index < state.instances.length - 1
                          ? () => state.move(item.id, 1)
                          : undefined,
                      archive: current ? undefined : () => setArchiving(item),
                    }}
                  />
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="px-1 text-muted-foreground text-xs">
            {t(deck ? 'deck_empty' : 'empty')}
          </p>
        )}
        {state.canManage &&
          (renderArchive ? (
            renderArchive(state.archived, state.restore)
          ) : (
            <ArchivedInstanceList
              archived={state.archived}
              count={(item) => (deck ? state.itemCount(item) : null)}
              disabled={state.pending}
              onRestore={state.restore}
            />
          ))}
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
      <ArchiveInstanceDialog
        title={archiving?.title ?? null}
        onCancel={() => setArchiving(null)}
        onConfirm={() => {
          if (archiving) state.archive(archiving.id);
          setArchiving(null);
        }}
      />
    </Popover>
  );
}
