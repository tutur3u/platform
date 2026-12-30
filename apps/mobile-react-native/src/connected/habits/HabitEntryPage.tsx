import React, { useRef, useState, useSyncExternalStore } from 'react';
import { Keyboard } from 'react-native';
import type { HabitEntryContent } from '../../data/habits-api';
import { HabitEntrySheet } from '../../features/habits/HabitEntrySheet';
import { HabitExerciseBlocksEditor } from '../../features/habits/HabitExerciseBlocksEditor';
import { getMessages, type Locale } from '../../l10n';
import {
  type HabitClock,
  type HabitEntryValue,
  type HabitExerciseBlock,
  habitToday,
} from '../../logic/habits';
import { parseDateKey } from '../../logic/shared/zonedTime';
import type {
  HabitEntryController,
  HabitEntryOutcome,
} from '../../state/habit-entry-controller';
import { Dialog, Text } from '../../ui';
import { DueDateSheet } from '../DueDateSheet';
import { screenStatus } from '../requestMessages';
import { dayText, entryText } from './habitItems';
import { entryChangeProblem, habitReadProblem } from './habitMessages';

export interface HabitEntryPageProps {
  readonly form: HabitEntryController;
  readonly scopeKey: string;
  readonly clock: () => HabitClock;
  readonly locale: Locale;
  /** Passes an outcome on, for the session that may have ended. */
  readonly watch: (
    outcome: Promise<HabitEntryOutcome>
  ) => Promise<HabitEntryOutcome>;
  readonly onClose: () => void;
}

const NOBODY = () => {};

/** Logs or changes one entry of a habit. */
export function HabitEntryPage({
  form,
  scopeKey,
  clock,
  locale,
  watch,
  onClose,
}: HabitEntryPageProps) {
  const m = getMessages(locale);
  const { load, failure, detail, entry, total, conflict } =
    useSyncExternalStore(form.subscribe, form.getSnapshot);
  const [day, setDay] = useState<string | null>(null);
  const [replacing, setReplacing] = useState(false);
  const answerDay = useRef<(day: string | null) => void>(NOBODY);
  const { timeZone } = clock();

  const finish = async (work: Promise<HabitEntryOutcome>) => {
    const outcome = await watch(work);
    if (outcome === 'saved') return;
    // The form shows the message and keeps what was typed.
    throw new Error(entryChangeProblem(outcome, locale));
  };
  const save = ({ entryDate, values, note, tags }: HabitEntryContent) =>
    finish(form.save({ entryDate, values, note, tags }));

  const tracker = detail?.tracker ?? null;
  const problem = failure ? habitReadProblem(failure, locale) : undefined;
  const shared = {
    scopeKey,
    timeZone,
    now: form.openedAt,
    status: screenStatus(
      load,
      detail || failure === 'dayTaken' ? null : failure,
      detail !== null
    ),
    offline: !detail && failure === 'offline',
    errorBanner: detail && failure ? entryChangeProblem(failure, locale) : null,
    errorDescription: problem,
    locale,
    canManage: true,
    onPickEntryDate: (current: string) => {
      Keyboard.dismiss();
      setDay(current);
      return new Promise<string | null>((resolve) => {
        answerDay.current = resolve;
      });
    },
    onBack: onClose,
    onRetry: detail ? undefined : () => void watchLoad(),
  };
  const watchLoad = () =>
    watch(form.load().then(() => form.getSnapshot().failure ?? 'saved'));
  const pickDay = (picked: string | null) => {
    setDay(null);
    answerDay.current(picked);
    answerDay.current = NOBODY;
  };

  const today = habitToday(clock());
  const blocks = entry?.values.exercise_blocks;
  return (
    <>
      {tracker?.composerMode === 'workout_session' ? (
        <HabitExerciseBlocksEditor
          {...shared}
          habitId={tracker.id}
          trackerName={tracker.name}
          defaultSets={tracker.composerConfig.defaultSets}
          defaultReps={tracker.composerConfig.defaultReps}
          defaultWeightUnit={tracker.composerConfig.defaultWeightUnit}
          supportedUnits={tracker.composerConfig.supportedUnits}
          initialBlocks={
            Array.isArray(blocks)
              ? (blocks as readonly HabitExerciseBlock[] as never)
              : undefined
          }
          initialEntryDate={entry?.entryDate}
          initialNote={entry?.note ?? ''}
          initialTags={entry?.tags.join(', ') ?? ''}
          preservedValues={entry?.values}
          onSave={async ({ entryDate, exerciseBlocks, values, note, tags }) => {
            await save({
              entryDate,
              values: {
                ...(values as Record<string, HabitEntryValue>),
                exercise_blocks: exerciseBlocks,
              },
              note,
              tags,
            });
            onClose();
          }}
        />
      ) : (
        <HabitEntrySheet
          {...shared}
          tracker={tracker}
          initialEntry={entry}
          currentPeriodTotal={total}
          latestValue={detail?.currentMember?.latestValue}
          latestOccurredAt={detail?.currentMember?.latestOccurredAt}
          onSave={save}
          onDeleteEntry={entry ? () => finish(form.remove()) : undefined}
        />
      )}
      {day ? (
        <DueDateSheet
          title={m.habitsEntryDateLabel}
          value={parseDateKey(day)}
          today={parseDateKey(today) ?? { year: 2026, month: 1, day: 1 }}
          locale={locale}
          onSelect={(picked) => {
            const key = [picked.year, picked.month, picked.day]
              .map((part) => String(part).padStart(2, '0'))
              .join('-');
            // Nothing can be done yet on a day to come.
            if (key <= today) pickDay(key);
          }}
          onClose={() => pickDay(null)}
        />
      ) : null}
      <Dialog
        testID="habit-entry-conflict"
        visible={conflict !== null}
        title={
          conflict?.kind === 'maybe'
            ? m.habitsMaybeLoggedTitle
            : m.taskConflictTitle
        }
        description={
          conflict?.kind === 'maybe'
            ? m.habitsMaybeLoggedBody
            : m.habitsEntryChangedBody
        }
        confirmLabel={m.taskConflictReplace}
        confirmTestID="habit-entry-conflict-replace"
        cancelLabel={m.taskDetailKeepEditing}
        destructive
        confirmLoading={replacing}
        onConfirm={() => {
          setReplacing(true);
          void watch(form.replaceTheirs()).then((outcome) => {
            setReplacing(false);
            if (outcome === 'saved') onClose();
          });
        }}
        onCancel={form.keepEditing}
      >
        {tracker && conflict?.theirs ? (
          <Text variant="body-sm">
            {[
              dayText(conflict.theirs.entryDate, locale),
              entryText(tracker, conflict.theirs, locale),
              conflict.theirs.note,
              conflict.theirs.tags.join(', '),
            ]
              .filter(Boolean)
              .join('\n')}
          </Text>
        ) : null}
      </Dialog>
    </>
  );
}
