import React, { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getMessages, type Locale } from '../../l10n';
import { Card, ListRow, Text, useTheme } from '../../ui';
import type {
  NoteVoiceActionItem,
  NoteVoiceJob,
  NoteVoiceRecommendation,
} from './partsTypes';

export interface NoteVoiceReviewSectionsProps {
  /** Required locked-note fence: when true, renders nothing and offers no actions. */
  locked: boolean;
  job: NoteVoiceJob;
  locale?: Locale;
}

interface CollapsibleSectionProps {
  title: string;
  defaultExpanded?: boolean;
  testID: string;
  children: React.ReactNode;
}

function CollapsibleSection({
  title,
  defaultExpanded = false,
  testID,
  children,
}: CollapsibleSectionProps) {
  const theme = useTheme();
  const [expanded, setExpanded] = useState(defaultExpanded);

  return (
    <Card padded={false} testID={testID}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={title}
        accessibilityState={{ expanded }}
        onPress={() => setExpanded((prev) => !prev)}
        style={({ pressed }) => [
          styles.sectionHeader,
          {
            minHeight: theme.mobile.touchTarget,
            paddingHorizontal: theme.space['4'],
            paddingVertical: theme.space['3'],
            backgroundColor: pressed ? theme.colors.hover : 'transparent',
          },
        ]}
      >
        <Text variant="ui" style={styles.sectionTitle}>
          {title}
        </Text>
        <Ionicons
          name={expanded ? 'chevron-up' : 'chevron-down'}
          size={18}
          color={theme.colors.mutedForeground}
          accessible={false}
          importantForAccessibility="no"
        />
      </Pressable>
      {expanded ? (
        <View
          style={{
            paddingHorizontal: theme.space['4'],
            paddingBottom: theme.space['4'],
            gap: theme.space['2'],
          }}
        >
          {children}
        </View>
      ) : null}
    </Card>
  );
}

function formatActionSubtitle(
  item: NoteVoiceActionItem,
  evidenceLabel: string
): string | undefined {
  const parts = [
    item.owner,
    item.dueDate,
    item.evidence ? `${evidenceLabel}: ${item.evidence}` : null,
  ].filter(
    (part): part is string => typeof part === 'string' && part.length > 0
  );
  return parts.length > 0 ? parts.join('\n') : undefined;
}

function formatRecommendationSubtitle(
  item: NoteVoiceRecommendation,
  evidenceLabel: string
): string | undefined {
  if (!item.evidence) return undefined;
  return `${evidenceLabel}: ${item.evidence}`;
}

export function NoteVoiceReviewSections({
  locked,
  job,
  locale = 'en',
}: NoteVoiceReviewSectionsProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  if (locked) {
    return null;
  }

  const artifact = job.artifact;
  const summary = artifact?.summary?.trim() ?? '';
  const decisions = (artifact?.decisions ?? []).filter(
    (line) => line.trim().length > 0
  );
  const actionItems = artifact?.actionItems ?? [];
  const recommendations = artifact?.recommendations ?? [];
  const openQuestions = (artifact?.openQuestions ?? []).filter(
    (line) => line.trim().length > 0
  );
  const transcript = job.transcript?.trim() ?? '';

  return (
    <View testID="note-voice-review-sections" style={{ gap: theme.space['2'] }}>
      {summary.length > 0 ? (
        <CollapsibleSection
          testID="note-voice-section-summary"
          title={m.notesVoiceSummary}
          defaultExpanded
        >
          <Text variant="body" selectable>
            {summary}
          </Text>
        </CollapsibleSection>
      ) : null}

      {decisions.length > 0 ? (
        <CollapsibleSection
          testID="note-voice-section-decisions"
          title={m.notesVoiceDecisions}
        >
          <Text variant="body" selectable>
            {decisions.join('\n')}
          </Text>
        </CollapsibleSection>
      ) : null}

      {actionItems.length > 0 ? (
        <CollapsibleSection
          testID="note-voice-section-actions"
          title={m.notesVoiceActions}
        >
          {actionItems.map((item, index) => (
            <ListRow
              key={`${item.task}-${index}`}
              title={item.task}
              subtitle={formatActionSubtitle(item, m.notesVoiceEvidence)}
              divider={index < actionItems.length - 1}
              style={styles.compactRow}
            />
          ))}
        </CollapsibleSection>
      ) : null}

      {recommendations.length > 0 ? (
        <CollapsibleSection
          testID="note-voice-section-recommendations"
          title={m.notesVoiceRecommendations}
        >
          {recommendations.map((item, index) => (
            <ListRow
              key={`${item.suggestion}-${index}`}
              title={item.suggestion}
              subtitle={formatRecommendationSubtitle(
                item,
                m.notesVoiceEvidence
              )}
              divider={index < recommendations.length - 1}
              style={styles.compactRow}
            />
          ))}
        </CollapsibleSection>
      ) : null}

      {openQuestions.length > 0 ? (
        <CollapsibleSection
          testID="note-voice-section-questions"
          title={m.notesVoiceQuestions}
        >
          <Text variant="body" selectable>
            {openQuestions.join('\n')}
          </Text>
        </CollapsibleSection>
      ) : null}

      {transcript.length > 0 ? (
        <CollapsibleSection
          testID="note-voice-section-transcript"
          title={m.notesVoiceTranscript}
        >
          <Text variant="body" selectable>
            {transcript}
          </Text>
        </CollapsibleSection>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  sectionTitle: {
    flex: 1,
  },
  compactRow: {
    paddingHorizontal: 0,
  },
});
