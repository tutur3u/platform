import React from 'react';
import { type Locale } from '../../l10n';
import { Button, Text } from '../../ui';
import { PrivateHabitsButton } from '../habits/PrivateHabitsPanel';
import { privateHabitMessages } from '../habits/privateHabitMessages';
import { clockText, localDay } from '../habits/privateHabits';
import type { PrivateHabitController } from '../habits/usePrivateHabits';
import type { HomeContent } from './HomeCards';
import type { PersonalProgress } from './homeLayout';
import type { HomePreferences } from './homePreferences';

// A local day has a single reversible total per metric, even after corrections.
export function privateProgress(
  controller: Pick<PrivateHabitController, 'day' | 'data'>
): PersonalProgress {
  const userId = 'local';
  const wsId = 'private';
  const noon = new Date(controller.day + 'T12:00:00').getTime();
  const days = Array.from({ length: 7 }, (_, i) => localDay(noon, i));
  const entries: Array<PersonalProgress['entries'][number]> = [];
  const trackers = (['water', 'focus'] as const).map((id) => {
    const active = days.map((day) => {
      if (!(controller.data?.days[day]?.[id] ?? 0)) return false;
      entries.push({ id: id + day, userId, wsId, trackerId: id });
      return true;
    });
    let currentStreak = 0;
    for (let i = active[0] ? 0 : 1; i < active.length && active[i]; i++)
      currentStreak++;
    return { id, streak: { currentStreak } };
  });
  return { userId, workspaceId: wsId, entries, trackers };
}

export function privateHome(
  controller: PrivateHabitController,
  preferences: HomePreferences,
  locale: Locale
): HomeContent {
  const m = privateHabitMessages[locale];
  const { today, data, busy, apply } = controller;
  return {
    preferences,
    progress: data ? privateProgress(controller) : undefined,
    cards: {
      habits: (
        <>
          <PrivateHabitsButton controller={controller} locale={locale} />
          {controller.error ? (
            <Text tone="destructive">{m[controller.error]}</Text>
          ) : null}
        </>
      ),
      water: today ? (
        <>
          <Text>{today.water} mL</Text>
          <Button
            variant="ghost"
            label="+250 mL"
            accessibilityLabel={m.add + ' 250 mL'}
            disabled={busy}
            onPress={() => void apply({ type: 'water', ml: 250 })}
          />
        </>
      ) : null,
      focus:
        today && data ? (
          <>
            <Text>{clockText(today.focus)}</Text>
            <Button
              variant="ghost"
              label={data.startedAt === null ? m.start : m.finish}
              disabled={busy}
              onPress={() =>
                void apply({
                  type: data.startedAt === null ? 'start' : 'finish',
                })
              }
            />
          </>
        ) : null,
    },
  };
}
