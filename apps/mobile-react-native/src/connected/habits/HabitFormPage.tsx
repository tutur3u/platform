import React, {
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react';
import { BackHandler, ScrollView } from 'react-native';
import { HabitFormScreen } from '../../features/habits/HabitFormScreen';
import { HabitTemplateChooser } from '../../features/habits/HabitTemplateChooser';
import type { HabitTemplateDefinition } from '../../features/habits/partsTypes';
import { getMessages, type Locale } from '../../l10n';
import {
  type HabitClock,
  habitToday,
  type HabitTracker,
} from '../../logic/habits';
import type {
  HabitFormController,
  HabitFormOutcome,
} from '../../state/habit-form-controller';
import { Dialog, Screen, Text, useTheme } from '../../ui';
import { screenStatus } from '../requestMessages';
import { useDayPicker } from '../useDayPicker';
import {
  habitTemplates,
  habitToFormValues,
  templateToFormValues,
  toHabitContent,
} from './habitFormValues';
import { targetText } from './habitItems';
import { habitChangeProblem, habitReadProblem } from './habitMessages';

export interface HabitFormPageProps {
  readonly form: HabitFormController;
  readonly scopeKey: string;
  readonly clock: () => HabitClock;
  readonly locale: Locale;
  /** Passes an outcome on, for the session that may have ended. */
  readonly watch: (
    outcome: Promise<HabitFormOutcome>
  ) => Promise<HabitFormOutcome>;
  readonly onClose: () => void;
}

/** Creates a habit from a template, or changes one. */
export function HabitFormPage({
  form,
  scopeKey,
  clock,
  locale,
  watch,
  onClose,
}: HabitFormPageProps) {
  const m = getMessages(locale);
  const { load, failure, habit, loggedFields, conflict } = useSyncExternalStore(
    form.subscribe,
    form.getSnapshot
  );
  const [template, setTemplate] = useState<HabitTemplateDefinition | null>(
    null
  );
  const [replacing, setReplacing] = useState(false);
  const [today] = useState(() => habitToday(clock()));
  const { pickDay, sheet } = useDayPicker({
    title: m.habitsStartDateLabel,
    today,
    locale,
  });
  const values = useMemo(() => {
    if (habit) return habitToFormValues(habit, locale);
    return template && templateToFormValues(template, today, locale);
  }, [habit, locale, template, today]);

  if (!form.habitId && !template) {
    return (
      <TemplatePage locale={locale} onSelect={setTemplate} onBack={onClose} />
    );
  }

  const reload = () =>
    void watch(form.load().then(() => form.getSnapshot().failure ?? 'saved'));
  return (
    <>
      <HabitFormScreen
        status={screenStatus(load, values ? null : failure, values !== null)}
        scopeKey={scopeKey}
        offline={!values && failure === 'offline'}
        errorBanner={
          values && failure ? habitChangeProblem(failure, locale) : null
        }
        errorDescription={
          failure ? habitReadProblem(failure, locale) : undefined
        }
        locale={locale}
        initialValues={values}
        defaultStartDate={today}
        editFields
        fieldKeysWithEntries={loggedFields}
        onPickStartDate={pickDay}
        onSave={async (payload) => {
          const outcome = await watch(
            form.save(toHabitContent(payload, today))
          );
          // The form shows the message and keeps what was typed.
          if (outcome !== 'saved') {
            throw new Error(habitChangeProblem(outcome, locale));
          }
          onClose();
        }}
        // What may be on the server already does not become another habit.
        onBack={() =>
          form.habitId || form.unconfirmed ? onClose() : setTemplate(null)
        }
        onRetry={values ? undefined : reload}
      />
      {sheet}
      <Dialog
        testID="habit-form-conflict"
        visible={conflict !== null}
        title={m.taskConflictTitle}
        description={m.habitChangedBody}
        confirmLabel={m.taskConflictReplace}
        confirmTestID="habit-form-conflict-replace"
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
        {conflict ? (
          <Text variant="body-sm">{habitText(conflict, locale)}</Text>
        ) : null}
      </Dialog>
    </>
  );
}

function habitText(habit: HabitTracker, locale: Locale): string {
  const m = getMessages(locale);
  const period =
    habit.targetPeriod === 'daily' ? m.habitsPeriodDaily : m.habitsPeriodWeekly;
  return [
    habit.name,
    habit.description,
    `${targetText(habit, locale)} · ${period}`,
    !habit.isActive && m.habitPaused,
  ]
    .filter(Boolean)
    .join('\n');
}

function TemplatePage({
  locale,
  onSelect,
  onBack,
}: {
  readonly locale: Locale;
  readonly onSelect: (template: HabitTemplateDefinition) => void;
  readonly onBack: () => void;
}) {
  const theme = useTheme();
  const m = getMessages(locale);
  const templates = useMemo(() => habitTemplates(locale), [locale]);
  useEffect(() => {
    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      () => {
        onBack();
        return true;
      }
    );
    return () => subscription.remove();
  }, [onBack]);
  return (
    <Screen title={m.habitsTemplateLabel} onBack={onBack} backLabel={m.navBack}>
      <ScrollView
        contentContainerStyle={{
          paddingHorizontal: theme.mobile.gutter,
          paddingVertical: theme.space['4'],
        }}
      >
        <HabitTemplateChooser
          titled={false}
          selectedTemplateId=""
          templates={templates}
          locale={locale}
          onSelect={onSelect}
        />
      </ScrollView>
    </Screen>
  );
}
