import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  ListRow,
  Section,
  Select,
  Switch,
  TextArea,
  TextField,
  useTheme,
  type SelectOption,
} from '../../ui';
import type {
  MailDeliveryProviderChoice,
  MailForwardingMode,
  MailGroupAttachmentsPolicy,
  MailGroupPostingPolicy,
  MailGroupSendAsPolicy,
  MailSettingsDraftFields,
  MailSettingsPendingSyncStatus,
} from './mailSettingsTypes';

export interface MailSettingsServerSectionsProps {
  locale: Locale;
  draft: MailSettingsDraftFields;
  editable: boolean;
  readOnlySnapshot: boolean;
  pendingSyncStatus: MailSettingsPendingSyncStatus | null;
  canEdit: boolean;
  canManageBlockedSenders: boolean;
  canManageOrganization: boolean;
  canSave: boolean;
  saving: boolean;
  onUpdateField: <K extends keyof MailSettingsDraftFields>(
    key: K,
    value: MailSettingsDraftFields[K]
  ) => void;
  onSave: () => void;
  onOpenBlockedSenders?: () => void;
  onOpenLabels?: () => void;
  onOpenFolders?: () => void;
}

export function MailSettingsServerSections({
  locale,
  draft,
  editable,
  readOnlySnapshot,
  pendingSyncStatus,
  canEdit,
  canManageBlockedSenders,
  canManageOrganization,
  canSave,
  saving,
  onUpdateField,
  onSave,
  onOpenBlockedSenders,
  onOpenLabels,
  onOpenFolders,
}: MailSettingsServerSectionsProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const deliveryProviderOptions = useMemo<
    readonly SelectOption<MailDeliveryProviderChoice>[]
  >(
    () => [
      { value: 'default', label: m.mailDomainDefault },
      { value: 'cloudflare', label: 'Cloudflare' },
      { value: 'ses', label: 'Amazon SES' },
    ],
    [m.mailDomainDefault]
  );

  const forwardingOptions = useMemo<
    readonly SelectOption<MailForwardingMode>[]
  >(
    () => [
      { value: 'off', label: m.mailForwardingOff },
      { value: 'catch_all', label: m.mailCatchAll },
      { value: 'mailbox', label: m.mailMailbox },
    ],
    [m.mailCatchAll, m.mailForwardingOff, m.mailMailbox]
  );

  const groupPostingOptions = useMemo<
    readonly SelectOption<MailGroupPostingPolicy>[]
  >(
    () => [
      { value: 'anyone', label: m.mailAnyone },
      { value: 'organization', label: m.mailOrganization },
      { value: 'members', label: m.mailMembers },
      { value: 'managers', label: m.mailManagers },
    ],
    [m.mailAnyone, m.mailManagers, m.mailMembers, m.mailOrganization]
  );

  const groupAttachmentsOptions = useMemo<
    readonly SelectOption<MailGroupAttachmentsPolicy>[]
  >(
    () => [
      { value: 'anyone', label: m.mailAnyone },
      { value: 'organization', label: m.mailOrganization },
      { value: 'members', label: m.mailMembers },
      { value: 'managers', label: m.mailManagers },
    ],
    [m.mailAnyone, m.mailManagers, m.mailMembers, m.mailOrganization]
  );

  const groupSendAsOptions = useMemo<
    readonly SelectOption<MailGroupSendAsPolicy>[]
  >(
    () => [
      { value: 'members', label: m.mailMembers },
      { value: 'managers', label: m.mailManagers },
    ],
    [m.mailManagers, m.mailMembers]
  );

  const pendingBanner = (() => {
    switch (pendingSyncStatus) {
      case 'queued':
        return {
          tone: 'offline' as const,
          title: m.offlineEditQueued,
          description: undefined,
        };
      case 'syncing':
        return {
          tone: 'info' as const,
          title: m.offlineEditSyncing,
          description: undefined,
        };
      case 'conflict':
        return {
          tone: 'warning' as const,
          title: m.offlineEditConflict,
          description: m.offlineChangesReview,
        };
      case 'failed':
        return {
          tone: 'error' as const,
          title: m.offlineEditFailed,
          description: undefined,
        };
      default:
        return null;
    }
  })();

  const organizeRows: {
    id: string;
    testID: string;
    title: string;
    icon: 'ban-outline' | 'pricetag-outline' | 'folder-outline';
    onPress: () => void;
  }[] = [];

  if (canEdit && canManageBlockedSenders && onOpenBlockedSenders) {
    organizeRows.push({
      id: 'blocked-senders',
      testID: 'mail-settings-blocked-senders',
      title: m.mailBlockedSenders,
      icon: 'ban-outline',
      onPress: onOpenBlockedSenders,
    });
  }
  if (canEdit && canManageOrganization && onOpenLabels) {
    organizeRows.push({
      id: 'labels',
      testID: 'mail-settings-labels',
      title: m.mailLabels,
      icon: 'pricetag-outline',
      onPress: onOpenLabels,
    });
  }
  if (canEdit && canManageOrganization && onOpenFolders) {
    organizeRows.push({
      id: 'folders',
      testID: 'mail-settings-folders',
      title: m.mailFolders,
      icon: 'folder-outline',
      onPress: onOpenFolders,
    });
  }

  return (
    <View style={{ gap: theme.space['4'] }}>
      {readOnlySnapshot ? (
        <Banner
          testID="mail-settings-readonly-banner"
          tone="offline"
          icon="cloud-offline-outline"
          title={m.mailSettingsReadOnly}
        />
      ) : null}

      {pendingBanner ? (
        <Banner
          testID="mail-settings-pending-banner"
          tone={pendingBanner.tone}
          title={pendingBanner.title}
          description={pendingBanner.description}
        />
      ) : null}

      <Section title={m.mailSettingsComposeGroup}>
        <View
          style={[
            styles.groupBody,
            { padding: theme.space['4'], gap: theme.space['3'] },
          ]}
        >
          <TextField
            testID="mail-settings-sender-name"
            label={m.mailSenderName}
            placeholder={m.mailSenderNamePlaceholder}
            helperText={m.mailSenderNameHelper}
            value={draft.senderName}
            onChangeText={(value) => onUpdateField('senderName', value)}
            maxLength={160}
            autoCapitalize="words"
            editable={editable}
          />
          <TextArea
            testID="mail-settings-signature"
            label={m.mailSignature}
            placeholder={m.mailSignaturePlaceholder}
            helperText={m.mailSignatureHelper}
            value={draft.signatureText}
            onChangeText={(value) => onUpdateField('signatureText', value)}
            editable={editable}
            minHeight={96}
          />
          <TextArea
            testID="mail-settings-signature-html"
            label={m.mailSignatureHtml}
            placeholder={m.mailSignatureHtmlPlaceholder}
            value={draft.signatureHtml}
            onChangeText={(value) => onUpdateField('signatureHtml', value)}
            editable={editable}
            minHeight={96}
          />
        </View>
      </Section>

      <Section title={m.mailSettingsAiGroup}>
        <View
          style={[
            styles.groupBody,
            { padding: theme.space['4'], gap: theme.space['3'] },
          ]}
        >
          <Switch
            testID="mail-settings-auto-draft"
            label={m.mailAutoDraft}
            description={m.mailAutoDraftDescription}
            value={draft.autoDraftEnabled}
            disabled={!editable}
            onValueChange={(value) => onUpdateField('autoDraftEnabled', value)}
          />
          <TextArea
            testID="mail-settings-instructions"
            label={m.mailDraftInstructions}
            placeholder={m.mailDraftInstructionsPlaceholder}
            helperText={m.mailDraftInstructionsHelper}
            value={draft.aiInstructions}
            onChangeText={(value) => onUpdateField('aiInstructions', value)}
            editable={editable}
            minHeight={96}
          />
        </View>
      </Section>

      <Section title={m.mailSettingsDeliveryGroup}>
        <View
          style={[
            styles.groupBody,
            { padding: theme.space['4'], gap: theme.space['3'] },
          ]}
        >
          <Select<MailDeliveryProviderChoice>
            testID="mail-settings-delivery-provider"
            label={m.mailDeliveryProvider}
            value={draft.deliveryProvider}
            options={deliveryProviderOptions}
            placeholder={m.mailSelectDeliveryProviderPlaceholder}
            closeLabel={m.commonClose}
            disabled={!editable}
            onChange={(value) => onUpdateField('deliveryProvider', value)}
          />

          {!draft.hasGroupPolicy ? (
            <>
              <Switch
                testID="mail-settings-smart-labels"
                label={m.mailSmartLabels}
                value={draft.smartLabelsEnabled}
                disabled={!editable}
                onValueChange={(value) =>
                  onUpdateField('smartLabelsEnabled', value)
                }
              />
              <Select<MailForwardingMode>
                testID="mail-settings-forwarding"
                label={m.mailForwarding}
                value={draft.forwardingMode}
                options={forwardingOptions}
                placeholder={m.mailSelectForwardingPlaceholder}
                closeLabel={m.commonClose}
                disabled={!editable}
                onChange={(value) => onUpdateField('forwardingMode', value)}
              />
              {draft.forwardingMode === 'mailbox' ? (
                <TextField
                  testID="mail-settings-forward-to"
                  label={m.mailForwardTo}
                  placeholder={m.mailForwardToPlaceholder}
                  value={draft.forwardTo}
                  onChangeText={(value) => onUpdateField('forwardTo', value)}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoCorrect={false}
                  editable={editable}
                />
              ) : null}
            </>
          ) : null}
        </View>
      </Section>

      {canEdit && draft.hasGroupPolicy ? (
        <Section title={m.mailSettingsGroupPermissions}>
          <View
            style={[
              styles.groupBody,
              { padding: theme.space['4'], gap: theme.space['3'] },
            ]}
          >
            <Select<MailGroupPostingPolicy>
              testID="mail-settings-group-posting"
              label={m.mailGroupPosting}
              value={draft.groupPosting}
              options={groupPostingOptions}
              placeholder={m.mailSelectGroupPolicyPlaceholder}
              closeLabel={m.commonClose}
              disabled={!editable}
              onChange={(value) => onUpdateField('groupPosting', value)}
            />
            <Select<MailGroupAttachmentsPolicy>
              testID="mail-settings-group-attachments"
              label={m.mailGroupAttachments}
              value={draft.groupAttachments}
              options={groupAttachmentsOptions}
              placeholder={m.mailSelectGroupPolicyPlaceholder}
              closeLabel={m.commonClose}
              disabled={!editable}
              onChange={(value) => onUpdateField('groupAttachments', value)}
            />
            <Select<MailGroupSendAsPolicy>
              testID="mail-settings-group-send-as"
              label={m.mailGroupSendAs}
              value={draft.groupSendAs}
              options={groupSendAsOptions}
              placeholder={m.mailSelectGroupPolicyPlaceholder}
              closeLabel={m.commonClose}
              disabled={!editable}
              onChange={(value) => onUpdateField('groupSendAs', value)}
            />
          </View>
        </Section>
      ) : null}

      {organizeRows.length > 0 ? (
        <Section title={m.mailSettingsOrganizeGroup}>
          {organizeRows.map((row, index) => (
            <ListRow
              key={row.id}
              testID={row.testID}
              title={row.title}
              leadingIcon={row.icon}
              showChevron
              divider={index < organizeRows.length - 1}
              disabled={saving}
              onPress={row.onPress}
            />
          ))}
        </Section>
      ) : null}

      {canEdit ? (
        <Button
          testID="mail-settings-save-button"
          label={m.commonSave}
          loading={saving}
          disabled={!canSave}
          onPress={onSave}
          fullWidth
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  groupBody: {
    width: '100%',
  },
});
