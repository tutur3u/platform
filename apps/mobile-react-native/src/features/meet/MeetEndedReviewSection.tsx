import React from 'react';
import { View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { Button, Card, EmptyState, Section, Text, useTheme } from '../../ui';
import type { MeetReviewSession } from './types';

export interface MeetEndedReviewSectionProps {
  locale: Locale;
  canReadNotes: boolean;
  reviewSessions?: readonly MeetReviewSession[];
  refreshing: boolean;
  onRefreshReview?: () => void;
}

export function MeetEndedReviewSection({
  locale,
  canReadNotes,
  reviewSessions,
  refreshing,
  onRefreshReview,
}: MeetEndedReviewSectionProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  return (
    <Section
      title={m.meetCallEnded}
      description={canReadNotes ? m.meetReviewHint : m.meetReviewPrivate}
      grouped={false}
    >
      <View style={{ gap: theme.space['3'] }}>
        {onRefreshReview ? (
          <Button
            testID="meet-review-refresh"
            label={m.commonRefresh}
            variant="outline"
            loading={refreshing}
            disabled={refreshing}
            onPress={onRefreshReview}
            fullWidth
          />
        ) : null}

        {canReadNotes ? (
          reviewSessions && reviewSessions.length > 0 ? (
            <View style={{ gap: theme.space['2'] }}>
              {reviewSessions.map((session) => (
                <Card key={session.id} testID={`meet-review-${session.id}`}>
                  <View style={{ gap: theme.space['2'] }}>
                    <Text variant="ui-sm">{session.title}</Text>
                    <Text variant="body">{session.summary}</Text>
                    {session.decisions?.map((decision, idx) => (
                      <Text
                        key={`d-${idx}`}
                        testID={`meet-review-${session.id}-decision-${idx}`}
                        variant="body-sm"
                      >
                        {decision}
                      </Text>
                    ))}
                    {session.actionItems?.map((item, idx) => (
                      <Text
                        key={`a-${idx}`}
                        testID={`meet-review-${session.id}-action-${idx}`}
                        variant="body-sm"
                      >
                        {item}
                      </Text>
                    ))}
                    {session.openQuestions?.map((question, idx) => (
                      <Text
                        key={`q-${idx}`}
                        testID={`meet-review-${session.id}-question-${idx}`}
                        variant="body-sm"
                        tone="muted"
                      >
                        {question}
                      </Text>
                    ))}
                  </View>
                </Card>
              ))}
            </View>
          ) : (
            <EmptyState
              icon="document-text-outline"
              title={m.meetReviewNoNotes}
            />
          )
        ) : null}
      </View>
    </Section>
  );
}
