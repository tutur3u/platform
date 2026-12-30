import React from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { Banner, Button, Dialog, ListRow, Sheet } from '../../ui';
import {
  buildLocalModelSourceUrl,
  type AssistantLocalModelSpec,
} from './partsTypes';
import { resolveSafeToolUrl, type SafeToolLink } from './toolUrl';

export interface AssistantLocalModelsDialogsProps {
  locale: Locale;
  isNoPermission: boolean;
  offline: boolean;
  enabled: boolean;
  canRemove: boolean;
  installedSet: ReadonlySet<string>;
  selectedModelId: string | null;
  infoVisible: boolean;
  infoDescription: string;
  actionsModel: AssistantLocalModelSpec | null;
  networkConfirmModel: AssistantLocalModelSpec | null;
  removeTarget: AssistantLocalModelSpec | null;
  removeLoading: boolean;
  removeError: string | null;
  pendingLink: SafeToolLink | null;
  hasSelectHandler: boolean;
  hasDownloadHandler: boolean;
  hasImportHandler: boolean;
  hasRemoveHandler: boolean;
  hasOpenUrlHandler: boolean;
  onCloseInfo: () => void;
  onCloseActions: () => void;
  onSelectFromActions: (modelId: string) => void;
  onInstallFromActions: (model: AssistantLocalModelSpec) => void;
  onRequestRemove: (model: AssistantLocalModelSpec) => void;
  onRequestExternalLink: (rawUrl: string) => void;
  onConfirmNetworkDownload: (wifiOnly: boolean) => void;
  onCancelNetworkDownload: () => void;
  onConfirmRemove: () => void;
  onCancelRemove: () => void;
  onConfirmExternalLink: () => void;
  onCancelExternalLink: () => void;
}

export function AssistantLocalModelsDialogs({
  locale,
  isNoPermission,
  offline,
  enabled,
  canRemove,
  installedSet,
  selectedModelId,
  infoVisible,
  infoDescription,
  actionsModel,
  networkConfirmModel,
  removeTarget,
  removeLoading,
  removeError,
  pendingLink,
  hasSelectHandler,
  hasDownloadHandler,
  hasImportHandler,
  hasRemoveHandler,
  hasOpenUrlHandler,
  onCloseInfo,
  onCloseActions,
  onSelectFromActions,
  onInstallFromActions,
  onRequestRemove,
  onRequestExternalLink,
  onConfirmNetworkDownload,
  onCancelNetworkDownload,
  onConfirmRemove,
  onCancelRemove,
  onConfirmExternalLink,
  onCancelExternalLink,
}: AssistantLocalModelsDialogsProps) {
  const m = getMessages(locale);

  const actionsModelLicense = actionsModel
    ? resolveSafeToolUrl(actionsModel.licenseUrl)
    : null;
  const actionsModelSource =
    actionsModel && actionsModel.requiresLicensedImport
      ? resolveSafeToolUrl(buildLocalModelSourceUrl(actionsModel))
      : null;

  return (
    <>
      <Sheet
        testID="assistant-local-actions-sheet"
        visible={!isNoPermission && actionsModel !== null}
        onClose={onCloseActions}
        title={actionsModel?.name}
        closeLabel={m.commonClose}
      >
        {actionsModel ? (
          <View style={styles.sheetList}>
            {installedSet.has(actionsModel.id) &&
            selectedModelId !== actionsModel.id ? (
              <ListRow
                testID="assistant-local-action-use"
                leadingIcon="checkmark-circle-outline"
                leadingTone="blue"
                title={m.assistantLocalUse}
                disabled={!enabled || !hasSelectHandler}
                divider
                onPress={() => {
                  const target = actionsModel;
                  onCloseActions();
                  onSelectFromActions(target.id);
                }}
              />
            ) : null}

            {!installedSet.has(actionsModel.id) ? (
              <ListRow
                testID="assistant-local-action-install"
                leadingIcon={
                  actionsModel.requiresLicensedImport
                    ? 'cloud-upload-outline'
                    : 'download-outline'
                }
                leadingTone="blue"
                title={
                  actionsModel.requiresLicensedImport
                    ? m.assistantLocalImport
                    : m.assistantLocalDownload
                }
                disabled={
                  !enabled ||
                  (actionsModel.requiresLicensedImport
                    ? !hasImportHandler
                    : offline || !hasDownloadHandler)
                }
                divider
                onPress={() => {
                  const target = actionsModel;
                  onCloseActions();
                  onInstallFromActions(target);
                }}
              />
            ) : null}

            {actionsModelLicense && hasOpenUrlHandler ? (
              <ListRow
                testID="assistant-local-action-license"
                leadingIcon="document-text-outline"
                title={m.assistantLocalLicense}
                subtitle={actionsModelLicense.host}
                divider={
                  Boolean(actionsModelSource) ||
                  installedSet.has(actionsModel.id)
                }
                onPress={() => {
                  onCloseActions();
                  onRequestExternalLink(actionsModelLicense.href);
                }}
              />
            ) : null}

            {actionsModelSource && hasOpenUrlHandler ? (
              <ListRow
                testID="assistant-local-action-source"
                leadingIcon="open-outline"
                title={m.assistantLocalDownloadSource}
                subtitle={actionsModelSource.host}
                divider={installedSet.has(actionsModel.id)}
                onPress={() => {
                  onCloseActions();
                  onRequestExternalLink(actionsModelSource.href);
                }}
              />
            ) : null}

            {installedSet.has(actionsModel.id) ? (
              <ListRow
                testID="assistant-local-action-remove"
                leadingIcon="trash-outline"
                leadingTone="destructive"
                destructive
                title={m.assistantLocalRemove}
                disabled={!canRemove || !hasRemoveHandler}
                onPress={() => {
                  const target = actionsModel;
                  onCloseActions();
                  onRequestRemove(target);
                }}
              />
            ) : null}
          </View>
        ) : null}
      </Sheet>

      <Dialog
        testID="assistant-local-info-dialog"
        visible={!isNoPermission && infoVisible}
        title={m.assistantLocalTitle}
        description={infoDescription}
        confirmLabel={m.commonDone}
        cancelLabel={m.commonClose}
        onConfirm={onCloseInfo}
        onCancel={onCloseInfo}
      />

      <Dialog
        testID="assistant-local-network-dialog"
        visible={!isNoPermission && networkConfirmModel !== null}
        title={m.downloadNetworkWarningTitle}
        description={m.downloadNetworkWarningBody}
        confirmLabel={m.downloadNetworkContinue}
        cancelLabel={m.commonCancel}
        onConfirm={() => onConfirmNetworkDownload(false)}
        onCancel={onCancelNetworkDownload}
      >
        <Button
          testID="assistant-local-network-wifi"
          label={m.downloadNetworkUseWifi}
          variant="secondary"
          onPress={() => onConfirmNetworkDownload(true)}
          fullWidth
        />
      </Dialog>

      <Dialog
        testID="assistant-local-remove-dialog"
        visible={!isNoPermission && removeTarget !== null}
        title={m.assistantLocalRemove}
        description={
          removeTarget
            ? formatMessage(
                m.assistantLocalRemoveConfirmDescription,
                { name: removeTarget.name },
                locale
              )
            : undefined
        }
        confirmLabel={m.assistantLocalRemove}
        cancelLabel={m.commonCancel}
        destructive
        confirmLoading={removeLoading}
        onConfirm={onConfirmRemove}
        onCancel={onCancelRemove}
      >
        {removeError ? (
          <Banner
            testID="assistant-local-remove-error"
            tone="error"
            title={removeError}
          />
        ) : null}
      </Dialog>

      <Dialog
        testID="assistant-local-link-dialog"
        visible={!isNoPermission && pendingLink !== null}
        title={m.assistantToolLinkConfirmTitle}
        description={
          pendingLink
            ? formatMessage(
                m.assistantToolLinkConfirmDescription,
                { host: pendingLink.host },
                locale
              )
            : undefined
        }
        confirmLabel={m.commonOpen}
        cancelLabel={m.commonCancel}
        onConfirm={onConfirmExternalLink}
        onCancel={onCancelExternalLink}
      />
    </>
  );
}

const styles = StyleSheet.create({
  sheetList: {
    width: '100%',
  },
});
