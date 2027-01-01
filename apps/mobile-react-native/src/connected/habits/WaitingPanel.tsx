import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import type { StoppedEntry, WaitingEntry } from '../../data/kept-entries';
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
  /** False when it was sent, and `alsoSent` does not say so. */
  readonly onDelete: (key: string, alsoSent: boolean) => Promise<boolean>;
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
    readonly key: string;
    readonly isSent: boolean;
  } | null>(null);
  const lock = useSubmitLock();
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

  if (waiting.length === 0) return null;
  return (
    <View style={{ gap: theme.space['2'] }}>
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
          <Card key={entry.key} testID={`habits-entry-${entry.key}`}>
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
                    testID={`habits-review-${entry.key}`}
                  />
                ) : entry.stopped ? (
                  <Button
                    label={m.commonRetry}
                    size="sm"
                    onPress={() => void onRetry(entry.key)}
                    testID={`habits-retry-${entry.key}`}
                  />
                ) : null}
                {entry.undone && entry.stopped === 'changed' ? (
                  <Button
                    label={m.habitsUndoDismiss}
                    variant="outline"
                    size="sm"
                    onPress={() => void onDelete(entry.key, false)}
                    testID={`habits-dismiss-${entry.key}`}
                  />
                ) : entry.undone ? null : (
                  <Button
                    label={m.commonDelete}
                    variant="outline"
                    size="sm"
                    onPress={() =>
                      setDeleting({
                        key: entry.key,
                        isSent: entry.sent.length > 0,
                      })
                    }
                    testID={`habits-drop-${entry.key}`}
                  />
                )}
              </View>
            </View>
          </Card>
        );
      })}
      <Dialog
        testID="habits-drop-dialog"
        visible={deleting !== null}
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
          const { key, isSent } = deleting;
          lock.run(async () => {
            // It can have been sent since the question appeared.
            const isDone = await onDelete(key, isSent);
            setDeleting(isDone ? null : { key, isSent: true });
          });
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  actions: { flexDirection: 'row', flexWrap: 'wrap' },
});
