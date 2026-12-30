import React from 'react';
import { getMessages, type Locale } from '../l10n';
import type { TaskNotice } from '../state/task-form-controller';
import { Banner } from '../ui';

const texts = {
  notAssigned: 'taskNotAssigned',
  maybeCreated: 'taskMaybeCreated',
  dueLater: 'taskDueLater',
  maybeDueLater: 'taskMaybeDueLater',
} as const;

/** Why a task that was just saved, or may have been, is not in the list. */
export function TaskNoticeBanner({
  notice,
  locale,
  onDismiss,
}: {
  readonly notice: TaskNotice;
  readonly locale: Locale;
  readonly onDismiss: () => void;
}) {
  const m = getMessages(locale);
  return (
    <Banner
      testID="task-notice"
      tone={notice === 'dueLater' ? 'info' : 'warning'}
      title={m[texts[notice]]}
      actionLabel={m.commonClose}
      onAction={onDismiss}
    />
  );
}
