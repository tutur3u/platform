import React, { useCallback, useState } from 'react';
import { Keyboard, View } from 'react-native';
import type { GoogleCalendar } from '../../data/calendar-add-api';
import { EventFormScreen } from '../../features/calendar/EventFormScreen';
import {
  formatMessage,
  getMessages,
  type Locale,
  type MessageKey,
} from '../../l10n';
import type { CalendarDay } from '../../logic/calendar';
import {
  type AddForm,
  type AddProblem,
  type CalendarAddController,
  type CalendarAddState,
  listProblemOf,
} from '../../state/calendar-add-controller';
import {
  type DraftTimeProblem,
  timeProblemOf,
  withStart,
} from '../../state/calendar-draft';
import { Banner, Button, Dialog, Select, Text, useTheme } from '../../ui';
import { dateTimeLabel } from './calendarItems';
import { EventTimeSheet } from './EventTimeSheet';
import { useHardwareBack } from './useHardwareBack';

const TITLE_MAX_LENGTH = 255;
const DESCRIPTION_MAX_LENGTH = 10_000;

const refusals: Record<AddProblem, MessageKey> = {
  notKept: 'calendarAddNotKept',
  notOffered: 'calendarAddNotOffered',
  invalid: 'taskRefused',
  calendarGone: 'calendarAddCalendarGone',
  tooLong: 'calendarAddTextTooLong',
  googleRefused: 'calendarAddGoogleRefused',
  idUsed: 'connectedUnavailable',
  offline: 'connectedOffline',
  signInAgain: 'connectedSessionEnded',
  forbidden: 'calendarNoPermission',
  rateLimited: 'connectedTooMany',
  unavailable: 'connectedUnavailable',
};

const timeProblems: Record<DraftTimeProblem, MessageKey> = {
  endBeforeStart: 'calendarAddEndBeforeStart',
  tooLong: 'calendarAddEventTooLong',
  startSkipped: 'calendarAddStartSkipped',
  endSkipped: 'calendarAddEndSkipped',
};

/** Why trying again did not help, where the person can do something about it. */
function reasonOf(problem: AddProblem, m: ReturnType<typeof getMessages>) {
  switch (problem) {
    case 'calendarGone':
      return m.calendarAddCalendarAway;
    case 'offline':
    case 'rateLimited':
    case 'unavailable':
    case 'notOffered':
    case 'notKept':
      return m[refusals[problem]];
    default:
      return null;
  }
}

/** Why there is no calendar to choose. Nothing is said while that is unknown. */
function noCalendarText(
  { calendars, calendarsFailure, notOffered }: CalendarAddState,
  m: ReturnType<typeof getMessages>
): string | undefined {
  if (notOffered) return m.calendarAddNotOffered;
  if (calendars) {
    return `${m.calendarAddNoCalendar}. ${m.calendarAddNoCalendarBody}`;
  }
  return calendarsFailure
    ? m[refusals[listProblemOf(calendarsFailure)]]
    : undefined;
}

type Question = 'leave' | 'change' | 'discard';

const questions: Record<
  Question,
  { title: MessageKey; body: MessageKey; confirm: MessageKey }
> = {
  leave: {
    title: 'officeDiscardTitle',
    body: 'calendarAddLeaveBody',
    confirm: 'officeDiscard',
  },
  change: {
    title: 'calendarAddChangeTitle',
    body: 'calendarAddChangeBody',
    confirm: 'calendarAddChange',
  },
  discard: {
    title: 'calendarAddDiscardTitle',
    body: 'calendarAddDiscardBody',
    confirm: 'calendarAddDiscard',
  },
};

/** The form of a new event in a connected Google calendar. */
export function EventAddPage({
  controller,
  state,
  form,
  today,
  locale,
}: {
  readonly controller: CalendarAddController;
  readonly state: CalendarAddState;
  readonly form: AddForm;
  readonly today: CalendarDay;
  readonly locale: Locale;
}) {
  const m = getMessages(locale);
  const { draft, dirty, saving, problem, unconfirmed } = form;
  const calendars = unconfirmed
    ? [unconfirmed.calendar]
    : (state.calendars ?? []);
  const { notOffered } = state;
  const [choosing, setChoosing] = useState<'start' | 'end' | null>(null);
  const [question, setQuestion] = useState<Question | null>(null);
  const [tried, setTried] = useState(false);
  const isLost = dirty && !unconfirmed;

  const back = useCallback(() => {
    if (saving) return;
    if (isLost) setQuestion('leave');
    else controller.closeForm();
  }, [saving, isLost, controller]);
  useHardwareBack(back);

  const timeProblem = timeProblemOf(draft);
  const choose = (which: 'start' | 'end') => () => {
    Keyboard.dismiss();
    setChoosing(which);
  };
  const confirm = () => {
    setQuestion(null);
    if (question === 'change') controller.changeUnconfirmed();
    else controller.discard();
  };
  const asked = question && questions[question];

  return (
    <>
      <EventFormScreen
        // Typed text stays in sight, also when no calendar is left.
        status={calendars.length > 0 || dirty ? 'ready' : 'empty'}
        emptyTitle={
          notOffered ? m.calendarAddNotOffered : m.calendarAddNoCalendar
        }
        emptyDescription={notOffered ? '' : m.calendarAddNoCalendarBody}
        errorBanner={
          problem && !unconfirmed
            ? formatMessage(m.taskNotSaved, { reason: m[refusals[problem]] })
            : null
        }
        locale={locale}
        mode="create"
        timedOnly
        readOnly={unconfirmed !== null}
        values={{
          title: draft.title,
          location: draft.location,
          description: draft.description,
          isAllDay: false,
          startLabel: dateTimeLabel(draft.start, locale),
          endLabel: dateTimeLabel(draft.end, locale),
          tone: 'blue',
          recurrence: 'none',
        }}
        titleMaxLength={TITLE_MAX_LENGTH}
        descriptionMaxLength={DESCRIPTION_MAX_LENGTH}
        dateTimeError={
          timeProblem && !unconfirmed ? m[timeProblems[timeProblem]] : null
        }
        timeNote={formatMessage(m.calendarAddTimeZone, {
          zone: draft.timeZone.replaceAll('_', ' '),
        })}
        // This page asks before it closes, also for the Back button.
        isDirty={false}
        saving={saving}
        onChange={({ title, location, description }) =>
          controller.change({ ...draft, title, location, description })
        }
        onPressStart={choose('start')}
        onPressEnd={choose('end')}
        onSave={() => {
          setTried(true);
          return controller.save();
        }}
        destination={
          <Destination
            calendars={calendars}
            chosen={unconfirmed?.calendar.connectionId ?? draft.connectionId}
            error={
              calendars.length === 0
                ? noCalendarText(state, m)
                : tried && !draft.connectionId
                  ? m.calendarAddChooseCalendar
                  : undefined
            }
            disabled={saving || unconfirmed !== null}
            locale={locale}
            onChoose={(connectionId) =>
              controller.change({ ...draft, connectionId })
            }
          />
        }
        actions={
          unconfirmed ? (
            <Unconfirmed
              saving={saving}
              reason={problem && reasonOf(problem, m)}
              locale={locale}
              onTryAgain={() => void controller.tryAgain()}
              onChange={() => setQuestion('change')}
              onDiscard={() => setQuestion('discard')}
            />
          ) : undefined
        }
        onBack={back}
      />
      {choosing ? (
        <EventTimeSheet
          title={
            choosing === 'start'
              ? m.calendarEventStartDate
              : m.calendarEventEndDate
          }
          value={draft[choosing]}
          today={today}
          locale={locale}
          onSelect={(value) => {
            setChoosing(null);
            controller.change(
              choosing === 'start'
                ? withStart(draft, value)
                : { ...draft, end: value }
            );
          }}
          onClose={() => setChoosing(null)}
        />
      ) : null}
      {asked ? (
        <Dialog
          testID={`event-add-${question}`}
          visible
          title={m[asked.title]}
          description={m[asked.body]}
          confirmLabel={m[asked.confirm]}
          confirmTestID="event-add-confirm"
          cancelLabel={m.commonCancel}
          destructive
          onConfirm={confirm}
          onCancel={() => setQuestion(null)}
        />
      ) : null}
    </>
  );
}

/** Which account the event goes to, and who else sees it. */
function Destination({
  calendars,
  chosen,
  error,
  disabled,
  locale,
  onChoose,
}: {
  readonly calendars: readonly GoogleCalendar[];
  readonly chosen: string | null;
  readonly error: string | undefined;
  readonly disabled: boolean;
  readonly locale: Locale;
  readonly onChoose: (connectionId: string) => void;
}) {
  const theme = useTheme();
  const m = getMessages(locale);
  const calendar = calendars.find(
    ({ connectionId }) => connectionId === chosen
  );
  return (
    <View style={{ gap: theme.space['2'] }}>
      <Select
        testID="event-add-calendar"
        label={m.calendarAddCalendar}
        value={chosen}
        options={calendars.map(({ connectionId, name, accountEmail }) => ({
          value: connectionId,
          label: name,
          description: accountEmail,
        }))}
        placeholder={m.calendarAddChooseCalendar}
        errorText={error}
        closeLabel={m.commonClose}
        disabled={disabled}
        onChange={onChoose}
      />
      {calendar ? (
        <Text testID="event-add-destination" variant="small" tone="muted">
          {formatMessage(m.calendarAddDestination, {
            account: calendar.accountEmail,
          })}
        </Text>
      ) : null}
    </View>
  );
}

function Unconfirmed({
  saving,
  reason,
  locale,
  onTryAgain,
  onChange,
  onDiscard,
}: {
  readonly saving: boolean;
  /** Why the last try did not help. */
  readonly reason: string | null;
  readonly locale: Locale;
  readonly onTryAgain: () => void;
  readonly onChange: () => void;
  readonly onDiscard: () => void;
}) {
  const theme = useTheme();
  const m = getMessages(locale);
  return (
    <View style={{ gap: theme.space['3'] }}>
      <Banner
        testID="event-add-unconfirmed"
        tone="warning"
        title={m.calendarAddUnconfirmed}
        description={[reason, m.calendarAddUnconfirmedBody]
          .filter(Boolean)
          .join(' ')}
      />
      <Button
        testID="event-add-again"
        label={m.calendarAddAgain}
        loading={saving}
        disabled={saving}
        onPress={onTryAgain}
        fullWidth
      />
      <Button
        testID="event-add-change"
        label={m.calendarAddChange}
        variant="outline"
        disabled={saving}
        onPress={onChange}
        fullWidth
      />
      <Button
        testID="event-add-discard"
        label={m.calendarAddDiscard}
        variant="outline"
        disabled={saving}
        onPress={onDiscard}
        fullWidth
      />
    </View>
  );
}
