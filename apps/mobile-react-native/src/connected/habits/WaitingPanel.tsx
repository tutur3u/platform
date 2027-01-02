import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import type {
  DroppedEntry,
  StoppedEntry,
  WaitingEntry,
} from '../../data/kept-entries';
import {
  formatMessage,
  getMessages,
  type Locale,
  type MessageKey,
} from '../../l10n';
import type { HabitRow } from '../../state/habits-controller';
import {
  Banner,
  Button,
  Card,
  Dialog,
  Text,
  useSubmitLock,
  useTheme,
} from '../../ui';
import { dayText, entryText } from './habitItems';

const REASONS: Record<StoppedEntry, MessageKey> = {
  changed: 'habitsWaitingChanged',
  gone: 'habitGone',
  refused: 'habitsWaitingRefused',
};

export interface WaitingPanelProps {
  readonly waiting: readonly WaitingEntry[];
  readonly habits: readonly HabitRow[] | null;
  readonly locale: Locale;
  readonly onReview: (key: string) => void;
  readonly onRetry: (key: string) => Promise<void>;
  readonly onDelete: (
    id: string,
    alsoSent: boolean
  ) => Promise<DroppedEntry | null>;
}

/** What is saved on this phone only, and what the person has to decide. */
export function WaitingPanel({
  waiting,
  habits,
  locale,
  onReview,
  onRetry,
  onDelete,
}: WaitingPanelProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const [showing, setShowing] = useState(false);
  /** With what the person is told about it, which is all they agree to. */
  const [deleting, setDeleting] = useState<{
    readonly id: string;
    readonly isSent: boolean;
    readonly isMissing?: boolean;
  } | null>(null);
  const lock = useSubmitLock();
  /** Sent or deleted while the question was open, which then has no answer. */
  const isMissing =
    deleting !== null &&
    (deleting.isMissing === true ||
      (!lock.isLocked && !waiting.some(({ id }) => id === deleting.id)));
  const stopped = waiting.filter((entry) => entry.stopped !== null);
  const unsent = waiting.filter(({ stopped: reason }) => reason === null);
  const undone = unsent.filter((entry) => entry.undone).length;
  const counts = [
    [m.habitsWaitingCount, unsent.length - undone, 'habits-waiting'],
    [m.habitsUndoWaitingCount, undone, 'habits-undo-waiting'],
  ] as const;
  const shown = showing ? waiting : stopped;

  const textOf = ({ habitId, content }: WaitingEntry) => {
    const tracker = habits?.find(({ card }) => card.tracker.id === habitId)
      ?.card.tracker;
    const day = dayText(content.entryDate, locale);
    return tracker
      ? {
          title: tracker.name,
          detail: `${day} · ${entryText(
            tracker,
            { values: content.values, primaryValue: null },
            locale
          )}`,
        }
      : { title: m.habitsWaitingUnknown, detail: day };
  };

  if (waiting.length === 0 && !isMissing) return null;
  return (
    <View style={{ gap: theme.space['2'] }}>
      {isMissing ? (
        <Banner
          tone="warning"
          title={m.habitsWaitingMissing}
          actionLabel={m.habitsUndoDismiss}
          onAction={() => setDeleting(null)}
          testID="habits-drop-missing"
        />
      ) : null}
      {counts.map(([text, count, testID]) =>
        count > 0 ? (
          <Banner
            key={testID}
            tone="offline"
            title={formatMessage(text, { count }, locale)}
            actionLabel={showing ? m.habitsWaitingHide : m.habitsWaitingShow}
            onAction={() => setShowing(!showing)}
            testID={testID}
          />
        ) : null
      )}
      {shown.map((entry) => {
        const { title, detail } = textOf(entry);
        return (
          <Card key={entry.id} testID={`habits-entry-${entry.id}`}>
            <View style={{ gap: theme.space['2'] }}>
              <Text variant="ui">{title}</Text>
              <Text variant="small" tone="muted">
                {detail}
              </Text>
              {entry.undone && entry.stopped !== 'changed' ? (
                <Text variant="body-sm">{m.habitsUndoWaiting}</Text>
              ) : null}
              {entry.stopped ? (
                <Text variant="body-sm">
                  {entry.undone && entry.stopped === 'changed'
                    ? m.habitsUndoChanged
                    : m[REASONS[entry.stopped]]}
                </Text>
              ) : null}
              <View style={[styles.actions, { gap: theme.space['2'] }]}>
                {entry.stopped === 'changed' && !entry.undone ? (
                  <Button
                    label={m.habitsWaitingReview}
                    size="sm"
                    onPress={() => onReview(entry.key)}
                    testID={`habits-review-${entry.id}`}
                  />
                ) : entry.stopped ? (
                  <Button
                    label={m.commonRetry}
                    size="sm"
                    onPress={() => void onRetry(entry.key)}
                    testID={`habits-retry-${entry.id}`}
                  />
                ) : null}
                {entry.undone && entry.stopped === 'changed' ? (
                  <Button
                    label={m.habitsUndoDismiss}
                    variant="outline"
                    size="sm"
                    onPress={() => void onDelete(entry.id, false)}
                    testID={`habits-dismiss-${entry.id}`}
                  />
                ) : entry.undone ? null : (
                  <Button
                    label={m.commonDelete}
                    variant="outline"
                    size="sm"
                    onPress={() =>
                      setDeleting({
                        id: entry.id,
                        isSent: entry.sent.length > 0,
                      })
                    }
                    testID={`habits-drop-${entry.id}`}
                  />
                )}
              </View>
            </View>
          </Card>
        );
      })}
      <Dialog
        testID="habits-drop-dialog"
        visible={deleting !== null && !isMissing}
        title={
          deleting?.isSent
            ? m.habitsWaitingDeleteSentTitle
            : m.habitsWaitingDeleteTitle
        }
        description={
          deleting?.isSent
            ? m.habitsWaitingDeleteSentBody
            : m.habitsWaitingDeleteBody
        }
        confirmLabel={
          deleting?.isSent ? m.habitsWaitingDeleteSent : m.commonDelete
        }
        cancelLabel={m.commonCancel}
        destructive
        confirmLoading={lock.isLocked}
        onCancel={() => setDeleting(null)}
        onConfirm={() => {
          if (!deleting) return;
          const { id, isSent } = deleting;
          lock.run(async () => {
            // It can have been sent since the question appeared.
            const result = await onDelete(id, isSent);
            if (result === 'sent') setDeleting({ id, isSent: true });
            else if (result === 'missing') {
              setDeleting({ id, isSent, isMissing: true });
            } else setDeleting(null);
          });
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  actions: { flexDirection: 'row', flexWrap: 'wrap' },
});
