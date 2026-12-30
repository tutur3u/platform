import React from 'react';
import { getMessages, type Locale } from '../../l10n';
import {
  formatMoney,
  moneyAccessibilityLabel,
} from '../../logic/finance/decimal';
import { Card, ListRow, Text } from '../../ui';
import {
  checkpointVarianceTextTone,
  isCheckpointPending,
} from './checkpointLogic';
import type { FinanceCheckpoint } from './checkpointTypes';

export interface CheckpointTimelineCardProps {
  checkpoints: readonly FinanceCheckpoint[];
  expanded: boolean;
  showAmounts: boolean;
  locale: Locale;
  disabled?: boolean;
  formatCheckedAt: (checkpoint: FinanceCheckpoint) => string;
  onToggleExpanded: () => void;
  onSelectCheckpoint: (checkpoint: FinanceCheckpoint) => void;
}

export function CheckpointTimelineCard({
  checkpoints,
  expanded,
  showAmounts,
  locale,
  disabled = false,
  formatCheckedAt,
  onToggleExpanded,
  onSelectCheckpoint,
}: CheckpointTimelineCardProps) {
  const m = getMessages(locale);

  return (
    <Card padded={false} testID="reconciliation-timeline-card">
      <ListRow
        testID="checkpoint-timeline-toggle"
        title={m.financeCheckpointsTimeline}
        leadingIcon="time-outline"
        value={String(checkpoints.length)}
        showChevron={!expanded}
        divider={expanded}
        accessibilityLabel={m.financeCheckpointsTimeline}
        onPress={onToggleExpanded}
      />
      {expanded
        ? checkpoints.map((checkpoint, index) => {
            const pending = isCheckpointPending(checkpoint);
            const checkedAtText = formatCheckedAt(checkpoint);
            const reviewCaption = checkpoint.reviewAvailable
              ? checkpoint.reviewedAt == null
                ? m.financeCheckpointNeedsReview
                : m.financeCheckpointReviewed
              : null;
            const syncCaption =
              checkpoint.syncStatus === 'queued'
                ? m.offlineEditQueued
                : checkpoint.syncStatus === 'failed'
                  ? m.offlineEditFailed
                  : checkpoint.syncStatus === 'conflict'
                    ? m.offlineEditConflict
                    : null;
            const subtitleParts = [
              checkpoint.note?.trim() || null,
              reviewCaption,
              syncCaption,
            ].filter((part): part is string => Boolean(part));
            const subtitle =
              subtitleParts.length > 0 ? subtitleParts.join(' · ') : undefined;

            const varianceFormatted = formatMoney(
              checkpoint.currentVariance,
              checkpoint.currency,
              { signed: true, showAmounts }
            );
            const varianceA11y = moneyAccessibilityLabel(varianceFormatted, {
              showAmounts,
              hiddenLabel: m.financeHiddenAmount,
              unreadableLabel: m.financeUnreadableAmount,
            });
            const varianceTone = showAmounts
              ? checkpointVarianceTextTone(checkpoint.currentVariance)
              : 'default';

            return (
              <ListRow
                key={checkpoint.id}
                testID={`checkpoint-row-${checkpoint.id}`}
                title={checkedAtText}
                subtitle={subtitle}
                leadingIcon="time-outline"
                divider={index < checkpoints.length - 1}
                accessibilityLabel={[
                  checkedAtText,
                  subtitle,
                  pending ? null : varianceA11y,
                ]
                  .filter(Boolean)
                  .join(', ')}
                trailing={
                  pending ? undefined : (
                    <Text
                      testID={`checkpoint-row-variance-${checkpoint.id}`}
                      variant="numeric"
                      tone={varianceTone}
                      accessibilityLabel={varianceA11y}
                    >
                      {varianceFormatted}
                    </Text>
                  )
                }
                onPress={() => {
                  if (!disabled) onSelectCheckpoint(checkpoint);
                }}
              />
            );
          })
        : null}
    </Card>
  );
}
