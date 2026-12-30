import React from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Banner,
  Card,
  ListRow,
  Section,
  Text,
  useTheme,
} from '../../ui';
import type { NoteTaskLineOutcome } from './partsTypes';

export interface NoteTaskConversionResultsProps {
  /** Required locked-note fence: when true, renders nothing and offers no actions. */
  locked: boolean;
  replacesConvertedLines: boolean;
  boardName: string;
  listName: string;
  outcomes: readonly NoteTaskLineOutcome[];
  locale?: Locale;
}

export function NoteTaskConversionResults({
  locked,
  replacesConvertedLines,
  boardName,
  listName,
  outcomes,
  locale = 'en',
}: NoteTaskConversionResultsProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  if (locked || outcomes.length === 0) return null;

  const createdCount = outcomes.filter(
    (item) => item.status === 'created'
  ).length;
  const failedCount = outcomes.length - createdCount;

  const summaryText = formatMessage(
    m.notesTaskSummaryCounts,
    { created: createdCount, total: outcomes.length },
    locale
  );
  const destinationText = formatMessage(
    m.notesTaskPreviewDestination,
    { board: boardName, list: listName },
    locale
  );

  const bannerTone =
    failedCount === 0 ? 'success' : createdCount === 0 ? 'error' : 'warning';

  return (
    <View
      testID="note-task-conversion-results"
      style={{ gap: theme.space['3'] }}
    >
      <Banner
        testID="note-task-conversion-summary-banner"
        tone={bannerTone}
        title={summaryText}
        description={destinationText}
      />

      <Section title={m.notesTaskResultsTitle}>
        {outcomes.map((outcome, index) => {
          const succeeded = outcome.status === 'created';
          return (
            <ListRow
              key={outcome.lineKey}
              testID={`note-task-outcome-${outcome.lineKey}`}
              title={outcome.text}
              subtitle={
                succeeded
                  ? undefined
                  : (outcome.errorMessage ?? m.notesTaskCreateError)
              }
              leadingIcon={
                succeeded ? 'checkmark-circle-outline' : 'alert-circle-outline'
              }
              leadingTone={succeeded ? 'green' : 'red'}
              trailing={
                <Badge
                  label={
                    succeeded
                      ? m.notesTaskResultCreated
                      : m.notesTaskResultFailed
                  }
                  tone={succeeded ? 'green' : 'red'}
                  calm
                />
              }
              divider={index < outcomes.length - 1}
            />
          );
        })}
      </Section>

      {replacesConvertedLines ? (
        <Card padded style={styles.noticeCard}>
          <Text variant="body-sm" tone="muted">
            {m.notesTaskLinesKeptNotice}
          </Text>
        </Card>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  noticeCard: {
    borderWidth: 1,
  },
});
