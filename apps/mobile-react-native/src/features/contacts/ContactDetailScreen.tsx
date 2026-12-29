import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Avatar,
  Badge,
  Banner,
  Dialog,
  IconButton,
  Screen,
  ScreenStateGate,
  Tabs,
  Text,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import {
  ContactAttendanceTab,
  ContactBillingTab,
  ContactDetailsTab,
  ContactFeedbackTab,
  ContactGroupsTab,
} from './ContactDetailTabs';
import { ContactFeedbackSheet } from './ContactFeedbackSheet';
import type {
  ContactDetailPermissions,
  ContactDetailRecord,
  ContactDetailTabKey,
  ContactFeedbackItem,
  ContactFeedbackSavePayload,
  ContactGroupMembershipItem,
  ContactLinkedAccount,
} from './types';

export interface ContactDetailScreenProps {
  scopeKey: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  contact: ContactDetailRecord | null;
  permissions: ContactDetailPermissions;
  currentActorId?: string | null;
  showAmounts?: boolean;
  activeTab: ContactDetailTabKey;
  availableGroups?: readonly { id: string; name: string }[];
  onTabChange: (tab: ContactDetailTabKey) => void;
  onEditContact?: () => void;
  onDeleteContact?: (contactId: string) => void | Promise<void>;
  onInviteAccount?: () => void;
  onUnlinkAccount?: (accountId: string) => void | Promise<void>;
  onRemoveGroup?: (groupId: string) => void | Promise<void>;
  onAddFeedback?: (payload: ContactFeedbackSavePayload) => void | Promise<void>;
  onEditFeedback?: (
    feedbackId: string,
    payload: ContactFeedbackSavePayload
  ) => void | Promise<void>;
  onDeleteFeedback?: (feedbackId: string) => void | Promise<void>;
  onPreviousAttendanceMonth?: () => void;
  onNextAttendanceMonth?: () => void;
  onLoadMoreInvoices?: () => void;
  onRetryBilling?: () => void;
  onBack?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
}

function resolveErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message.trim();
  }
  return fallback;
}

export function ContactDetailScreen({
  scopeKey,
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  contact,
  permissions,
  currentActorId,
  showAmounts = false,
  activeTab,
  availableGroups = [],
  onTabChange,
  onEditContact,
  onDeleteContact,
  onInviteAccount,
  onUnlinkAccount,
  onRemoveGroup,
  onAddFeedback,
  onEditFeedback,
  onDeleteFeedback,
  onPreviousAttendanceMonth,
  onNextAttendanceMonth,
  onLoadMoreInvoices,
  onRetryBilling,
  onBack,
  onRetry,
  errorDescription,
}: ContactDetailScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [unlinkingAccount, setUnlinkingAccount] =
    useState<ContactLinkedAccount | null>(null);
  const [removingGroup, setRemovingGroup] =
    useState<ContactGroupMembershipItem | null>(null);
  const [deletingFeedback, setDeletingFeedback] =
    useState<ContactFeedbackItem | null>(null);
  const [feedbackSheetOpen, setFeedbackSheetOpen] = useState(false);
  const [editingFeedback, setEditingFeedback] =
    useState<ContactFeedbackItem | null>(null);
  const [feedbackSessionId, setFeedbackSessionId] = useState(0);
  const [dialogError, setDialogError] = useState<string | null>(null);

  const generationRef = useRef(0);
  const activeDialogGenRef = useRef(0);

  useEffect(() => {
    generationRef.current += 1;
    setConfirmDeleteOpen(false);
    setUnlinkingAccount(null);
    setRemovingGroup(null);
    setDeletingFeedback(null);
    setFeedbackSheetOpen(false);
    setEditingFeedback(null);
    setDialogError(null);
  }, [scopeKey, contact?.id]);

  const dialogLock = useSubmitLock({
    onError: (error) => {
      if (generationRef.current !== activeDialogGenRef.current) return;
      setDialogError(resolveErrorMessage(error, m.commonSomethingWentWrong));
    },
  });

  const tabs = useMemo(
    () => [
      { key: 'details' as const, label: m.contactsDetails },
      { key: 'groups' as const, label: m.contactsGroups },
      { key: 'attendance' as const, label: m.contactsAttendance },
      { key: 'feedback' as const, label: m.crmFeedback },
      { key: 'billing' as const, label: m.financeInvoices },
    ],
    [m]
  );

  const liveEditingFeedback = useMemo(() => {
    if (!editingFeedback) return null;
    return (
      contact?.feedbacks.find((item) => item.id === editingFeedback.id) ??
      editingFeedback
    );
  }, [contact?.feedbacks, editingFeedback]);

  const hasContactReadAccess =
    permissions.canViewPublicInfo || permissions.canViewPrivateInfo;
  const effectiveStatus: ScreenStatus =
    status === 'no-permission' ||
    (!hasContactReadAccess && status !== 'loading' && status !== 'error')
      ? 'no-permission'
      : status;
  const isNoPermission = effectiveStatus === 'no-permission';

  const title =
    !isNoPermission && permissions.canViewPublicInfo && contact
      ? contact.displayTitle
      : m.contactsTitle;

  const canShowHeaderActions =
    !isNoPermission &&
    contact !== null &&
    (effectiveStatus === 'ready' || offline);

  const openAddFeedback = () => {
    if (!permissions.canManageFeedback || !onAddFeedback) return;
    setEditingFeedback(null);
    setFeedbackSessionId((prev) => prev + 1);
    setFeedbackSheetOpen(true);
  };

  const openEditFeedback = (item: ContactFeedbackItem) => {
    if (!permissions.canManageFeedback || !onEditFeedback) return;
    setEditingFeedback(item);
    setFeedbackSessionId((prev) => prev + 1);
    setFeedbackSheetOpen(true);
  };

  const runScopedDialogMutation = (
    action: () => void | Promise<void>,
    onSuccess: () => void
  ) => {
    setDialogError(null);
    const requestGen = generationRef.current;
    activeDialogGenRef.current = requestGen;
    dialogLock.run(async () => {
      await action();
      if (generationRef.current !== requestGen) return;
      setDialogError(null);
      onSuccess();
    });
  };

  const deleteContactDescription =
    !isNoPermission && permissions.canViewPublicInfo && contact?.displayTitle
      ? formatMessage(
          m.crmDeleteUserConfirmNamed,
          { name: contact.displayTitle },
          locale
        )
      : m.crmDeleteUserConfirm;

  const deleteFeedbackDescription = deletingFeedback
    ? formatMessage(
        m.crmDeleteFeedbackConfirm,
        { group: deletingFeedback.groupName },
        locale
      )
    : undefined;

  return (
    <Screen
      title={title}
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        canShowHeaderActions ? (
          <View style={[styles.headerActions, { gap: theme.space['1'] }]}>
            {permissions.canManageContact && onEditContact ? (
              <IconButton
                testID="contact-edit-button"
                icon="create-outline"
                variant="surface"
                accessibilityLabel={m.crmEditUser}
                onPress={onEditContact}
              />
            ) : null}
            {permissions.canDeleteContact && onDeleteContact ? (
              <IconButton
                testID="contact-delete-button"
                icon="trash-outline"
                variant="destructive"
                accessibilityLabel={m.commonDelete}
                disabled={dialogLock.isLocked}
                onPress={() => {
                  setDialogError(null);
                  setConfirmDeleteOpen(true);
                }}
              />
            ) : null}
          </View>
        ) : null
      }
    >
      <ScreenStateGate
        status={effectiveStatus}
        offline={offline}
        hasSavedContent={!isNoPermission && contact !== null}
        errorBanner={isNoPermission ? null : errorBanner}
        emptyIcon="person-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.contactsEmpty,
          errorTitle: m.commonSomethingWentWrong,
          errorDescription: errorDescription ?? m.homeSectionLoadFailed,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.contactsTitle,
          noPermissionDescription: m.contactsPermissionDenied,
        }}
      >
        {!isNoPermission && contact ? (
          <ScrollView
            contentContainerStyle={{
              paddingHorizontal: theme.mobile.gutter,
              paddingVertical: theme.space['4'],
              gap: theme.space['4'],
            }}
          >
            <View style={[styles.hero, { gap: theme.space['2'] }]}>
              <Avatar
                name={title}
                uri={permissions.canViewPublicInfo ? contact.avatarUrl : null}
                size={56}
              />
              <Text variant="ui" align="center">
                {title}
              </Text>
              <View style={[styles.badges, { gap: theme.space['1'] }]}>
                {contact.isGuest ? (
                  <Badge label={m.crmGuestUser} tone="orange" />
                ) : null}
                {contact.isArchived ? (
                  <Badge
                    label={
                      contact.archivedUntilLabel
                        ? `${m.crmArchivedUntil}: ${contact.archivedUntilLabel}`
                        : m.crmArchived
                    }
                    tone="neutral"
                  />
                ) : null}
              </View>
            </View>

            <Tabs<ContactDetailTabKey>
              testID="contact-detail-tabs"
              scrollable
              value={activeTab}
              onChange={onTabChange}
              items={tabs}
            />

            {activeTab === 'details' ? (
              <ContactDetailsTab
                contact={contact}
                permissions={permissions}
                currentActorId={currentActorId}
                locale={locale}
                isBusy={dialogLock.isLocked}
                onInviteAccount={onInviteAccount}
                onRequestUnlink={
                  onUnlinkAccount
                    ? (account) => {
                        setDialogError(null);
                        setUnlinkingAccount(account);
                      }
                    : undefined
                }
              />
            ) : null}

            {activeTab === 'groups' ? (
              <ContactGroupsTab
                groups={contact.groups}
                permissions={permissions}
                locale={locale}
                isBusy={dialogLock.isLocked}
                onRequestRemoveGroup={
                  onRemoveGroup
                    ? (group) => {
                        setDialogError(null);
                        setRemovingGroup(group);
                      }
                    : undefined
                }
              />
            ) : null}

            {activeTab === 'attendance' ? (
              <ContactAttendanceTab
                contact={contact}
                permissions={permissions}
                offline={offline}
                locale={locale}
                onPreviousMonth={onPreviousAttendanceMonth}
                onNextMonth={onNextAttendanceMonth}
              />
            ) : null}

            {activeTab === 'feedback' ? (
              <ContactFeedbackTab
                feedbacks={contact.feedbacks}
                permissions={permissions}
                locale={locale}
                isBusy={dialogLock.isLocked}
                onAddFeedback={onAddFeedback ? openAddFeedback : undefined}
                onRequestEditFeedback={
                  onEditFeedback ? openEditFeedback : undefined
                }
                onRequestDeleteFeedback={
                  onDeleteFeedback
                    ? (item) => {
                        setDialogError(null);
                        setDeletingFeedback(item);
                      }
                    : undefined
                }
              />
            ) : null}

            {activeTab === 'billing' ? (
              <ContactBillingTab
                contact={contact}
                permissions={permissions}
                showAmounts={showAmounts}
                locale={locale}
                onLoadMore={onLoadMoreInvoices}
                onRetry={onRetryBilling}
              />
            ) : null}
          </ScrollView>
        ) : null}
      </ScreenStateGate>

      <ContactFeedbackSheet
        visible={
          !isNoPermission && permissions.canManageFeedback && feedbackSheetOpen
        }
        scopeKey={scopeKey}
        contactId={contact?.id ?? null}
        sessionId={feedbackSessionId}
        editingFeedback={liveEditingFeedback}
        availableGroups={availableGroups}
        canManageFeedback={permissions.canManageFeedback}
        locale={locale}
        onClose={() => {
          setFeedbackSheetOpen(false);
          setEditingFeedback(null);
        }}
        onAddFeedback={onAddFeedback}
        onEditFeedback={onEditFeedback}
      />

      <Dialog
        visible={
          !isNoPermission && permissions.canDeleteContact && confirmDeleteOpen
        }
        title={m.commonDelete}
        description={deleteContactDescription}
        confirmLabel={m.commonDelete}
        cancelLabel={m.commonCancel}
        destructive
        confirmLoading={dialogLock.isLocked}
        onConfirm={() => {
          if (!contact || !onDeleteContact || !permissions.canDeleteContact) {
            return;
          }
          const contactId = contact.id;
          runScopedDialogMutation(
            () => onDeleteContact(contactId),
            () => setConfirmDeleteOpen(false)
          );
        }}
        onCancel={() => {
          if (!dialogLock.isLocked) {
            setDialogError(null);
            setConfirmDeleteOpen(false);
          }
        }}
        testID="contact-delete-dialog"
      >
        {dialogError ? (
          <Banner
            testID="contact-dialog-error"
            title={dialogError}
            tone="error"
          />
        ) : null}
      </Dialog>

      <Dialog
        visible={
          !isNoPermission &&
          unlinkingAccount !== null &&
          (permissions.canManageContact ||
            (Boolean(currentActorId) && unlinkingAccount.id === currentActorId))
        }
        title={m.crmContactAccountUnlink}
        description={m.crmContactAccountUnlinkConfirm}
        confirmLabel={m.crmContactAccountUnlink}
        cancelLabel={m.commonCancel}
        destructive
        confirmLoading={dialogLock.isLocked}
        onConfirm={() => {
          if (!unlinkingAccount || !onUnlinkAccount) return;
          const isSelfAccount =
            Boolean(currentActorId) && unlinkingAccount.id === currentActorId;
          if (!permissions.canManageContact && !isSelfAccount) return;
          const id = unlinkingAccount.id;
          runScopedDialogMutation(
            () => onUnlinkAccount(id),
            () => setUnlinkingAccount(null)
          );
        }}
        onCancel={() => {
          if (!dialogLock.isLocked) {
            setDialogError(null);
            setUnlinkingAccount(null);
          }
        }}
        testID="contact-unlink-dialog"
      >
        {dialogError ? (
          <Banner
            testID="contact-dialog-error"
            title={dialogError}
            tone="error"
          />
        ) : null}
      </Dialog>

      <Dialog
        visible={
          !isNoPermission &&
          permissions.canManageGroups &&
          removingGroup !== null
        }
        title={m.crmRemoveGroupMember}
        description={formatMessage(
          m.crmRemoveGroupMemberConfirm,
          { contact: title },
          locale
        )}
        confirmLabel={m.crmRemoveGroupMember}
        cancelLabel={m.commonCancel}
        destructive
        confirmLoading={dialogLock.isLocked}
        onConfirm={() => {
          if (
            !removingGroup ||
            !onRemoveGroup ||
            !permissions.canManageGroups
          ) {
            return;
          }
          const id = removingGroup.id;
          runScopedDialogMutation(
            () => onRemoveGroup(id),
            () => setRemovingGroup(null)
          );
        }}
        onCancel={() => {
          if (!dialogLock.isLocked) {
            setDialogError(null);
            setRemovingGroup(null);
          }
        }}
        testID="contact-remove-group-dialog"
      >
        {dialogError ? (
          <Banner
            testID="contact-dialog-error"
            title={dialogError}
            tone="error"
          />
        ) : null}
      </Dialog>

      <Dialog
        visible={
          !isNoPermission &&
          permissions.canManageFeedback &&
          deletingFeedback !== null
        }
        title={m.commonDelete}
        description={deleteFeedbackDescription}
        confirmLabel={m.commonDelete}
        cancelLabel={m.commonCancel}
        destructive
        confirmLoading={dialogLock.isLocked}
        onConfirm={() => {
          if (
            !deletingFeedback ||
            !onDeleteFeedback ||
            !permissions.canManageFeedback
          ) {
            return;
          }
          const id = deletingFeedback.id;
          runScopedDialogMutation(
            () => onDeleteFeedback(id),
            () => setDeletingFeedback(null)
          );
        }}
        onCancel={() => {
          if (!dialogLock.isLocked) {
            setDialogError(null);
            setDeletingFeedback(null);
          }
        }}
        testID="contact-delete-feedback-dialog"
      >
        {dialogError ? (
          <Banner
            testID="contact-dialog-error"
            title={dialogError}
            tone="error"
          />
        ) : null}
      </Dialog>
    </Screen>
  );
}

const styles = StyleSheet.create({
  headerActions: { flexDirection: 'row', alignItems: 'center' },
  hero: { alignItems: 'center' },
  badges: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center' },
});
