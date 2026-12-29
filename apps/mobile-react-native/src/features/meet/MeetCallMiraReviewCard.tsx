import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  Card,
  Dialog,
  Text,
  useSubmitLock,
  useTheme,
} from '../../ui';
import { MeetCallMessageBody } from './MeetCallMessageBody';
import type {
  MeetCallAdmission,
  MeetMiraReviewAction,
  MeetMiraReviewDecisionPayload,
  MeetMiraReviewItem,
} from './callTypes';

export interface MeetCallMiraReviewCardProps {
  scopeKey: string;
  admission: MeetCallAdmission;
  review: MeetMiraReviewItem;
  offline?: boolean;
  locale?: Locale;
  onDecide?: (payload: MeetMiraReviewDecisionPayload) => void | Promise<void>;
  onRequestOpenLink?: (link: { href: string; host: string }) => void;
}

function formatApprovalInput(input: unknown): string {
  try {
    return JSON.stringify(input, null, 2) ?? '';
  } catch {
    return '';
  }
}

export function MeetCallMiraReviewCard({
  scopeKey,
  admission,
  review,
  offline = false,
  locale = 'en',
  onDecide,
  onRequestOpenLink,
}: MeetCallMiraReviewCardProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [confirmAction, setConfirmAction] = useState<
    'approve' | 'share' | null
  >(null);
  const [failed, setFailed] = useState(false);
  const epochRef = useRef(0);
  const decideEpochRef = useRef(0);

  const lock = useSubmitLock({
    onError: () => {
      if (decideEpochRef.current === epochRef.current) {
        setFailed(true);
      }
    },
  });

  useEffect(() => {
    epochRef.current += 1;
    setConfirmAction(null);
    setFailed(false);
  }, [scopeKey, review.id, review.revision]);

  useEffect(() => {
    if (admission !== 'admitted') {
      epochRef.current += 1;
      setConfirmAction(null);
      setFailed(false);
    }
  }, [admission]);

  if (admission !== 'admitted') {
    return null;
  }

  const approvals = review.approvals ?? [];
  const isReady = review.status === 'ready';
  const isInterrupted = review.status === 'interrupted';

  const submitDecision = (action: MeetMiraReviewAction) => {
    if (!onDecide || lock.isLocked) return;
    const epoch = epochRef.current;
    decideEpochRef.current = epoch;
    setFailed(false);
    lock.run(async () => {
      await onDecide({
        messageId: review.id,
        revision: review.revision,
        action,
      });
      if (epochRef.current === epoch) {
        setConfirmAction(null);
      }
    });
  };

  return (
    <>
      <Card testID={`meet-mira-review-${review.id}`}>
        <View style={{ gap: theme.space['2'] }}>
          <Text variant="ui-sm">{m.meetMiraReviews}</Text>
          {review.workspaceName.trim().length > 0 ? (
            <Text variant="small" tone="muted">
              {review.workspaceName}
            </Text>
          ) : null}

          {review.text && review.text.length > 0 ? (
            <MeetCallMessageBody
              body={review.text}
              locale={locale}
              onRequestOpenLink={onRequestOpenLink}
              testID={`meet-mira-review-body-${review.id}`}
            />
          ) : null}

          {approvals.map((approval, index) => (
            <View
              key={`${approval.toolName}-${index}`}
              style={[
                styles.approvalBlock,
                {
                  backgroundColor: theme.colors.surfaceSunken,
                  borderRadius: theme.radius.md,
                  padding: theme.space['2'],
                  gap: theme.space['1'],
                },
              ]}
            >
              <Text variant="ui-sm">
                {approval.toolName.replace(/_/g, ' ')}
              </Text>
              <Text variant="body-sm" tone="muted" selectable>
                {formatApprovalInput(approval.input)}
              </Text>
            </View>
          ))}

          {failed ? (
            <Banner
              testID={`meet-mira-review-error-${review.id}`}
              tone="error"
              title={m.meetMiraActionFailed}
            />
          ) : null}

          {isReady && onDecide ? (
            <View style={[styles.actionsRow, { gap: theme.space['2'] }]}>
              {approvals.length > 0 ? (
                <>
                  <Button
                    testID={`meet-mira-review-approve-${review.id}`}
                    label={m.meetMiraApprove}
                    size="sm"
                    variant="primary"
                    loading={lock.isLocked}
                    disabled={lock.isLocked || offline}
                    onPress={() => setConfirmAction('approve')}
                  />
                  <Button
                    testID={`meet-mira-review-deny-${review.id}`}
                    label={m.meetMiraDeny}
                    size="sm"
                    variant="outline"
                    disabled={lock.isLocked || offline}
                    onPress={() => submitDecision('deny')}
                  />
                </>
              ) : (
                <>
                  <Button
                    testID={`meet-mira-review-share-${review.id}`}
                    label={m.meetShareWithEveryone}
                    size="sm"
                    variant="primary"
                    loading={lock.isLocked}
                    disabled={lock.isLocked || offline}
                    onPress={() => setConfirmAction('share')}
                  />
                  <Button
                    testID={`meet-mira-review-discard-${review.id}`}
                    label={m.meetMiraDiscard}
                    size="sm"
                    variant="outline"
                    disabled={lock.isLocked || offline}
                    onPress={() => submitDecision('discard')}
                  />
                </>
              )}
            </View>
          ) : null}

          {isInterrupted && onDecide ? (
            <Button
              testID={`meet-mira-review-discard-${review.id}`}
              label={m.meetMiraDiscard}
              size="sm"
              variant="outline"
              loading={lock.isLocked}
              disabled={lock.isLocked || offline}
              onPress={() => submitDecision('discard')}
            />
          ) : null}
        </View>
      </Card>

      <Dialog
        visible={confirmAction !== null}
        testID={`meet-mira-review-confirm-${review.id}`}
        title={
          confirmAction === 'approve'
            ? m.meetMiraApprovalTitle
            : m.meetShareWithEveryone
        }
        description={
          confirmAction === 'approve' ? m.meetMiraApprovalHint : m.meetShareHint
        }
        confirmLabel={
          confirmAction === 'approve' ? m.meetMiraApprove : m.meetShareConfirm
        }
        cancelLabel={m.commonCancel}
        confirmLoading={lock.isLocked}
        onConfirm={() => {
          if (confirmAction) submitDecision(confirmAction);
        }}
        onCancel={() => {
          if (!lock.isLocked) setConfirmAction(null);
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  approvalBlock: {
    width: '100%',
  },
  actionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
  },
});
