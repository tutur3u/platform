import React from 'react';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import type {
  CalendarAddController,
  CalendarAddState,
} from '../../state/calendar-add-controller';
import { Banner } from '../../ui';

/** Above the calendar: an event that is not confirmed, or what became of it. */
export function EventAddNotice({
  controller,
  state: { form, notice },
  onOpen,
  locale,
}: {
  readonly controller: CalendarAddController;
  readonly state: CalendarAddState;
  readonly onOpen: () => void;
  readonly locale: Locale;
}) {
  const m = getMessages(locale);
  if (form?.unconfirmed) {
    return (
      <Banner
        testID="event-add-notice"
        tone="warning"
        title={m.calendarAddUnconfirmed}
        description={form.draft.title}
        actionLabel={m.calendarAddOpen}
        onAction={onOpen}
      />
    );
  }
  if (!notice) return null;
  return (
    <Banner
      testID="event-add-notice"
      tone={notice.kind === 'added' ? 'success' : 'warning'}
      title={
        notice.kind === 'added'
          ? formatMessage(m.calendarAddSaved, { account: notice.accountEmail })
          : notice.kind === 'deleted'
            ? m.calendarAddDeleted
            : m.calendarAddMaybeMissing
      }
      actionLabel={m.commonClose}
      onAction={controller.dismissNotice}
    />
  );
}
