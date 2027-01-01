import React, { useState, useSyncExternalStore } from 'react';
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
import type {
  HabitEntryController,
  HabitEntryOutcome,
} from '../../state/habit-entry-controller';
import { Banner, Dialog, Text } from '../../ui';
import { screenStatus } from '../requestMessages';
import { useHoldSignIn } from '../shell/signInHold';
import { useDayPicker } from '../useDayPicker';
import { dayText, entryText } from './habitItems';
import { entryChangeProblem, habitReadProblem } from './habitMessages';

export interface HabitEntryPageProps {
  readonly form: HabitEntryController;
  /** The day a new entry starts with. Null means today. */
  readonly day?: string | null;
  readonly scopeKey: string;
  /** True where other people see the entries. */
  readonly shared: boolean;
  readonly clock: () => HabitClock;
  readonly locale: Locale;
  /** Passes an outcome on, for the session that may have ended. */
  readonly watch: (
    outcome: Promise<HabitEntryOutcome>
  ) => Promise<HabitEntryOutcome>;
  readonly onClose: () => void;
}

/** Logs or changes one entry of a habit. */
export function HabitEntryPage({
  form,
  day = null,
  scopeKey,
  shared: inShared,
  clock,
  locale,
  watch,
  onClose,
}: HabitEntryPageProps) {
  const m = getMessages(locale);
  const { load, failure, detail, entry, total, conflict } =
    useSyncExternalStore(form.subscribe, form.getSnapshot);
  const [unsaved, setUnsaved] = useState(false);
  useHoldSignIn(unsaved);
  const [replacing, setReplacing] = useState(false);
  const { timeZone } = clock();
  const today = habitToday(clock());
  const { pickDay, sheet: daySheet } = useDayPicker({
    title: m.habitsEntryDateLabel,
    today,
    // Nothing can be done yet on a day to come.
    last: today,
    locale,
  });

  const finish = async (work: Promise<HabitEntryOutcome>) => {
    const outcome = await watch(work);
    if (outcome === 'saved' || outcome === 'kept') return;
    // The form shows the message and keeps what was typed.
    throw new Error(entryChangeProblem(outcome, locale));
  };
  const save = ({ entryDate, values, note, tags }: HabitEntryContent) =>
    finish(form.save({ entryDate, values, note, tags }));

  const replace = async () => {
    setReplacing(true);
    try {
      const outcome = await watch(form.replaceTheirs());
      // The server changed since, so there is another question to answer.
      if (outcome === 'conflict') return;
      // A kept entry stays in the list until it went through.
      if (outcome === 'saved' || outcome === 'kept' || form.resumes) onClose();
    } catch {
      form.keepEditing();
    } finally {
      setReplacing(false);
    }
  };

  const tracker = detail?.tracker ?? null;
  const problem = failure ? habitReadProblem(failure, locale) : undefined;
  const shared = {
    scopeKey,
    timeZone,
    now: form.openedAt,
    status: screenStatus(
      load,
      // Neither comes from a habit that cannot be shown.
      detail ||
        failure === 'dayTaken' ||
        failure === 'entryChanged' ||
        failure === 'notKept'
        ? null
        : failure,
      detail !== null
    ),
    offline: !detail && failure === 'offline',
    errorBanner: detail && failure ? entryChangeProblem(failure, locale) : null,
    errorDescription: problem,
    locale,
    canManage: true,
    onPickEntryDate: pickDay,
    onBack: onClose,
    onUnsavedChange: setUnsaved,
    notice: inShared ? <Banner title={m.habitsSharedHabit} /> : null,
    onRetry: detail ? undefined : () => void watchLoad(),
  };
  const watchLoad = () =>
    watch(form.load().then(() => form.getSnapshot().failure ?? 'saved'));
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
          initialEntryDate={entry?.entryDate ?? day}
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
          initialDate={day}
          currentPeriodTotal={total}
          latestValue={detail?.currentMember?.latestValue}
          latestOccurredAt={detail?.currentMember?.latestOccurredAt}
          onSave={save}
          onDeleteEntry={entry ? () => finish(form.remove()) : undefined}
        />
      )}
      {daySheet}
      <Dialog
        testID="habit-entry-conflict"
        visible={conflict !== null}
        title={
          conflict?.kind === 'maybe'
            ? m.habitsMaybeLoggedTitle
            : conflict?.kind === 'missing'
              ? m.habitsMissingTitle
              : m.taskConflictTitle
        }
        description={
          conflict?.kind === 'maybe'
            ? m.habitsMaybeLoggedBody
            : conflict?.kind === 'missing'
              ? m.habitsMissingBody
              : m.habitsEntryChangedBody
        }
        confirmLabel={
          conflict?.kind === 'missing'
            ? m.habitsMissingAdd
            : m.taskConflictReplace
        }
        confirmTestID="habit-entry-conflict-replace"
        cancelLabel={m.taskDetailKeepEditing}
        destructive={conflict?.kind !== 'missing'}
        confirmLoading={replacing}
        onConfirm={() => void replace()}
        onCancel={form.resumes ? onClose : form.keepEditing}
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
        {conflict && failure === 'notKept' ? (
          <Banner
            tone="warning"
            title={m.habitsEntryOnlyHere}
            testID="habit-entry-not-kept"
          />
        ) : null}
      </Dialog>
    </>
  );
}
