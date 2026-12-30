import React from 'react';
import { StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  MASKED_AMOUNT,
  moneyAccessibilityLabel,
} from '../../logic/shared/money';
import {
  Badge,
  Banner,
  Button,
  Card,
  EmptyState,
  IconButton,
  Section,
  SkeletonRows,
  Text,
  useTheme,
  type BadgeTone,
} from '../../ui';
import type {
  ContactAttendanceMark,
  ContactDetailPermissions,
  ContactDetailRecord,
  ContactFeedbackItem,
  ContactGroupMembershipItem,
  ContactLinkedAccount,
} from './types';

function present(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : null;
}

export interface ContactDetailsTabProps {
  contact: ContactDetailRecord;
  permissions: ContactDetailPermissions;
  currentActorId?: string | null;
  locale: Locale;
  isBusy: boolean;
  onInviteAccount?: () => void;
  onRequestUnlink?: (account: ContactLinkedAccount) => void;
}

export function ContactDetailsTab({
  contact,
  permissions,
  currentActorId,
  locale,
  isBusy,
  onInviteAccount,
  onRequestUnlink,
}: ContactDetailsTabProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const detailRows: { label: string; value: string }[] = [];
  if (permissions.canViewPublicInfo) {
    const fullName = present(contact.fullName);
    const displayName = present(contact.displayName);
    if (fullName) detailRows.push({ label: m.crmFullName, value: fullName });
    if (displayName) {
      detailRows.push({ label: m.crmDisplayName, value: displayName });
    }
  }
  if (permissions.canViewPrivateInfo) {
    const privateFields: readonly [string, string | null | undefined][] = [
      [m.emailLabel, contact.email],
      [m.crmPhone, contact.phone],
      [m.crmAddress, contact.address],
      [m.crmBirthday, contact.birthdayLabel],
      [m.crmGender, contact.genderLabel],
      [m.crmEthnicity, contact.ethnicity],
      [m.crmGuardian, contact.guardian],
      [m.crmNationalId, contact.nationalId],
      [m.crmNote, contact.note],
    ];
    for (const [label, raw] of privateFields) {
      const value = present(raw);
      if (value) detailRows.push({ label, value });
    }
  }

  const canInviteAccount =
    permissions.canManageContact &&
    permissions.canViewPublicInfo &&
    permissions.canViewPrivateInfo &&
    contact.linkedAccounts.length === 0 &&
    Boolean(onInviteAccount);

  return (
    <View style={{ gap: theme.space['4'] }}>
      <Section title={m.contactsDetails} grouped={false}>
        {detailRows.length === 0 ? (
          <EmptyState icon="person-outline" title={m.contactsEmpty} />
        ) : (
          <Card testID="contact-details-card">
            <View style={{ gap: theme.space['2'] }}>
              {detailRows.map((row) => (
                <View key={row.label} style={{ gap: 2 }}>
                  <Text variant="label" tone="muted">
                    {row.label}
                  </Text>
                  <Text variant="body" selectable>
                    {row.value}
                  </Text>
                </View>
              ))}
            </View>
          </Card>
        )}
      </Section>

      {permissions.canViewPublicInfo ? (
        <Section title={m.contactsLinkedAccounts} grouped={false}>
          <View style={{ gap: theme.space['2'] }}>
            {contact.linkedAccounts.length === 0 ? (
              <Card>
                <View style={{ gap: theme.space['2'] }}>
                  <Text variant="small" tone="muted">
                    {m.crmContactAccountNone}
                  </Text>
                  {canInviteAccount && onInviteAccount ? (
                    <Button
                      testID="contact-invite-account"
                      label={m.crmContactAccountInvitation}
                      size="sm"
                      variant="outline"
                      disabled={isBusy}
                      onPress={onInviteAccount}
                    />
                  ) : null}
                </View>
              </Card>
            ) : (
              contact.linkedAccounts.map((acc) => {
                const isSelfAccount =
                  Boolean(currentActorId) && acc.id === currentActorId;
                const canUnlinkAccount =
                  Boolean(onRequestUnlink) &&
                  acc.canUnlink !== false &&
                  (permissions.canManageContact || isSelfAccount);

                return (
                  <Card
                    key={acc.id}
                    testID={`contact-linked-account-${acc.id}`}
                  >
                    <View
                      style={[styles.rowBetween, { gap: theme.space['2'] }]}
                    >
                      <View style={styles.flex}>
                        <Text variant="ui-sm">{acc.displayName}</Text>
                        {acc.email && permissions.canViewPrivateInfo ? (
                          <Text variant="small" tone="muted">
                            {acc.email}
                          </Text>
                        ) : null}
                      </View>
                      {canUnlinkAccount && onRequestUnlink ? (
                        <Button
                          testID={`contact-unlink-${acc.id}`}
                          label={m.crmContactAccountUnlink}
                          size="sm"
                          variant="destructive"
                          disabled={isBusy}
                          onPress={() => onRequestUnlink(acc)}
                        />
                      ) : null}
                    </View>
                  </Card>
                );
              })
            )}
          </View>
        </Section>
      ) : null}
    </View>
  );
}

export function ContactGroupsTab({
  groups,
  permissions,
  locale,
  isBusy,
  onRequestRemoveGroup,
}: {
  groups: readonly ContactGroupMembershipItem[];
  permissions: ContactDetailPermissions;
  locale: Locale;
  isBusy: boolean;
  onRequestRemoveGroup?: (group: ContactGroupMembershipItem) => void;
}) {
  const theme = useTheme();
  const m = getMessages(locale);

  if (!permissions.canViewGroups) {
    return (
      <EmptyState icon="lock-closed-outline" title={m.crmPermissionDenied} />
    );
  }
  if (groups.length === 0) {
    return <EmptyState icon="people-outline" title={m.contactsEmptyGroups} />;
  }
  return (
    <View style={{ gap: theme.space['2'] }}>
      {groups.map((item) => (
        <Card key={item.id} testID={`contact-group-${item.id}`}>
          <View style={[styles.rowBetween, { gap: theme.space['2'] }]}>
            <View style={styles.flex}>
              <Text variant="ui-sm">{item.groupName}</Text>
            </View>
            <Badge
              label={
                item.role === 'teacher' ? m.crmGroupTeacher : m.crmGroupStudent
              }
              tone={item.role === 'teacher' ? 'purple' : 'blue'}
            />
            {permissions.canManageGroups &&
            item.canRemove &&
            onRequestRemoveGroup ? (
              <Button
                testID={`contact-group-remove-${item.id}`}
                label={m.crmRemoveGroupMember}
                size="sm"
                variant="destructive"
                disabled={isBusy}
                onPress={() => onRequestRemoveGroup(item)}
              />
            ) : null}
          </View>
        </Card>
      ))}
    </View>
  );
}

function attendanceMeta(
  mark: ContactAttendanceMark,
  m: ReturnType<typeof getMessages>
): { label: string; tone: BadgeTone } {
  switch (mark) {
    case 'present':
      return { label: m.contactsPresent, tone: 'green' };
    case 'late':
      return { label: m.contactsLate, tone: 'orange' };
    case 'absent':
      return { label: m.contactsAbsent, tone: 'destructive' };
    default:
      return { label: m.contactsAttendanceClear, tone: 'neutral' };
  }
}

export function ContactAttendanceTab({
  contact,
  permissions,
  offline,
  locale,
  onPreviousMonth,
  onNextMonth,
}: {
  contact: ContactDetailRecord;
  permissions: ContactDetailPermissions;
  offline: boolean;
  locale: Locale;
  onPreviousMonth?: () => void;
  onNextMonth?: () => void;
}) {
  const theme = useTheme();
  const m = getMessages(locale);

  if (!permissions.canCheckAttendance) {
    return (
      <EmptyState
        icon="lock-closed-outline"
        title={m.contactsAttendanceUnavailable}
      />
    );
  }
  if (!contact.attendance) {
    return (
      <EmptyState
        icon={offline ? 'cloud-offline-outline' : 'calendar-outline'}
        title={
          offline
            ? m.contactsAttendanceOffline
            : m.contactsAttendanceHistoryEmpty
        }
      />
    );
  }

  const { attendance } = contact;
  return (
    <View style={{ gap: theme.space['3'] }}>
      <View style={[styles.rowBetween, { gap: theme.space['2'] }]}>
        {onPreviousMonth ? (
          <IconButton
            testID="contact-attendance-prev"
            icon="chevron-back"
            variant="surface"
            accessibilityLabel={m.contactsPreviousMonth}
            onPress={onPreviousMonth}
          />
        ) : null}
        <Text variant="ui" align="center" style={styles.flex}>
          {attendance.monthLabel}
        </Text>
        {onNextMonth ? (
          <IconButton
            testID="contact-attendance-next"
            icon="chevron-forward"
            variant="surface"
            accessibilityLabel={m.contactsNextMonth}
            onPress={onNextMonth}
          />
        ) : null}
      </View>

      <Card testID="contact-attendance-summary">
        <View style={styles.rowBetween}>
          <Text variant="small" tone="green">
            {`${m.contactsPresent}: ${attendance.presentCount}`}
          </Text>
          <Text variant="small" tone="orange">
            {`${m.contactsLate}: ${attendance.lateCount}`}
          </Text>
          <Text variant="small" tone="destructive">
            {`${m.contactsAbsent}: ${attendance.absentCount}`}
          </Text>
        </View>
      </Card>

      {attendance.entries.length === 0 ? (
        <EmptyState
          icon="calendar-outline"
          title={m.contactsAttendanceHistoryEmpty}
        />
      ) : (
        attendance.entries.map((entry) => {
          const meta = attendanceMeta(entry.status, m);
          return (
            <Card key={entry.id} testID={`contact-attendance-${entry.id}`}>
              <View style={[styles.rowBetween, { gap: theme.space['2'] }]}>
                <View style={styles.flex}>
                  <Text variant="ui-sm">{entry.groupName}</Text>
                  <Text variant="small" tone="muted">
                    {entry.dateLabel}
                  </Text>
                </View>
                <Badge label={meta.label} tone={meta.tone} />
              </View>
            </Card>
          );
        })
      )}
    </View>
  );
}

export function ContactFeedbackTab({
  feedbacks,
  permissions,
  locale,
  isBusy,
  onAddFeedback,
  onRequestEditFeedback,
  onRequestDeleteFeedback,
}: {
  feedbacks: readonly ContactFeedbackItem[];
  permissions: ContactDetailPermissions;
  locale: Locale;
  isBusy: boolean;
  onAddFeedback?: () => void;
  onRequestEditFeedback?: (item: ContactFeedbackItem) => void;
  onRequestDeleteFeedback?: (item: ContactFeedbackItem) => void;
}) {
  const theme = useTheme();
  const m = getMessages(locale);

  if (!permissions.canViewGroups) {
    return (
      <EmptyState icon="lock-closed-outline" title={m.crmPermissionDenied} />
    );
  }

  return (
    <View style={{ gap: theme.space['3'] }}>
      {permissions.canManageFeedback && onAddFeedback ? (
        <Button
          testID="contact-add-feedback"
          label={m.crmAddFeedback}
          variant="primary"
          disabled={isBusy}
          onPress={onAddFeedback}
          fullWidth
        />
      ) : null}

      {feedbacks.length === 0 ? (
        <EmptyState icon="chatbubble-outline" title={m.crmFeedback} />
      ) : (
        feedbacks.map((item) => (
          <Card key={item.id} testID={`contact-feedback-${item.id}`}>
            <View style={{ gap: theme.space['2'] }}>
              <View style={[styles.rowBetween, { gap: theme.space['2'] }]}>
                <Text variant="ui-sm" style={styles.flex}>
                  {item.groupName}
                </Text>
                {item.syncPending ? (
                  <Badge label={m.offlineEditQueued} tone="orange" />
                ) : null}
                {item.requireAttention ? (
                  <Badge label={m.crmRequireAttention} tone="destructive" />
                ) : null}
              </View>
              <Text variant="body">{item.content}</Text>
              <View style={[styles.rowBetween, { gap: theme.space['2'] }]}>
                <Text variant="small" tone="muted" style={styles.flex}>
                  {item.createdAtLabel}
                </Text>
                {permissions.canManageFeedback &&
                (onRequestEditFeedback || onRequestDeleteFeedback) ? (
                  <View style={[styles.actionRow, { gap: theme.space['2'] }]}>
                    {onRequestEditFeedback ? (
                      <Button
                        testID={`contact-feedback-edit-${item.id}`}
                        label={m.commonEdit}
                        size="sm"
                        variant="outline"
                        disabled={isBusy}
                        onPress={() => onRequestEditFeedback(item)}
                      />
                    ) : null}
                    {onRequestDeleteFeedback ? (
                      <Button
                        testID={`contact-feedback-delete-${item.id}`}
                        label={m.commonDelete}
                        size="sm"
                        variant="destructive"
                        disabled={isBusy}
                        onPress={() => onRequestDeleteFeedback(item)}
                      />
                    ) : null}
                  </View>
                ) : null}
              </View>
            </View>
          </Card>
        ))
      )}
    </View>
  );
}

export function ContactBillingTab({
  contact,
  permissions,
  showAmounts = false,
  locale,
  onLoadMore,
  onRetry,
}: {
  contact: ContactDetailRecord;
  permissions: ContactDetailPermissions;
  showAmounts?: boolean;
  locale: Locale;
  onLoadMore?: () => void;
  onRetry?: () => void;
}) {
  const theme = useTheme();
  const m = getMessages(locale);

  if (
    !permissions.canViewInvoices ||
    !permissions.canViewPrivateInfo ||
    contact.billing?.denied
  ) {
    return (
      <EmptyState icon="lock-closed-outline" title={m.crmBillingUnavailable} />
    );
  }

  const billing = contact.billing;
  if (!billing) {
    return <EmptyState icon="receipt-outline" title={m.financeInvoiceEmpty} />;
  }

  const formatVisibleAmount = (rawLabel: string) => {
    const displayed = showAmounts ? rawLabel : MASKED_AMOUNT;
    const accessibilityLabel = moneyAccessibilityLabel(displayed, {
      showAmounts,
      hiddenLabel: m.financeHiddenAmount,
      unreadableLabel: m.financeUnreadableAmount,
    });
    return { displayed, accessibilityLabel };
  };

  const outstandingRaw = present(billing.outstandingLabel);
  const outstandingAmount = outstandingRaw
    ? formatVisibleAmount(outstandingRaw)
    : null;

  return (
    <View style={{ gap: theme.space['3'] }}>
      {outstandingAmount ? (
        <Card testID="contact-billing-outstanding">
          <View style={[styles.rowBetween, { gap: theme.space['2'] }]}>
            <Text variant="ui-sm" style={styles.flex}>
              {m.crmOutstandingSubscriptions}
            </Text>
            <Text
              testID="contact-billing-outstanding-amount"
              variant="numeric"
              tone="orange"
              accessibilityLabel={outstandingAmount.accessibilityLabel}
            >
              {outstandingAmount.displayed}
            </Text>
          </View>
        </Card>
      ) : null}

      {billing.invoices.map((inv) => {
        const total = formatVisibleAmount(inv.totalLabel);
        const statusLabel = present(inv.statusLabel);
        const note = present(inv.note);

        return (
          <Card key={inv.id} testID={`contact-invoice-${inv.id}`}>
            <View style={[styles.rowBetween, { gap: theme.space['2'] }]}>
              <View style={[styles.flex, { gap: theme.space['1'] }]}>
                <Text variant="ui-sm">{inv.title}</Text>
                <Text variant="small" tone="muted">
                  {inv.dateLabel}
                </Text>
                {note ? (
                  <Text variant="small" tone="muted">
                    {note}
                  </Text>
                ) : null}
                {statusLabel ? (
                  <Badge
                    testID={`contact-invoice-status-${inv.id}`}
                    label={statusLabel}
                    tone="neutral"
                  />
                ) : null}
              </View>
              <Text
                testID={`contact-invoice-total-${inv.id}`}
                variant="numeric"
                accessibilityLabel={total.accessibilityLabel}
              >
                {total.displayed}
              </Text>
            </View>
          </Card>
        );
      })}

      {billing.loading ? (
        <SkeletonRows
          testID="contact-billing-loading"
          count={1}
          loadingLabel={m.commonLoading}
        />
      ) : billing.failed ? (
        <Banner
          testID="contact-billing-error"
          tone="error"
          title={m.commonSomethingWentWrong}
          description={m.homeSectionLoadFailed}
          actionLabel={onRetry ? m.commonRetry : undefined}
          onAction={onRetry}
        />
      ) : billing.invoices.length === 0 ? (
        <EmptyState icon="receipt-outline" title={m.financeInvoiceEmpty} />
      ) : billing.hasMore && onLoadMore ? (
        <Button
          testID="contact-billing-load-more"
          label={m.commonLoadMore}
          variant="outline"
          onPress={onLoadMore}
          fullWidth
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
});
