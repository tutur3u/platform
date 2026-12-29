import React from 'react';
import { StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { Dialog, IconButton, useTheme } from '../../ui';

export interface FinanceHeaderActionsProps {
  locale: Locale;
  showAmounts?: boolean;
  canCreate: boolean;
  createLabel: string;
  createTestID: string;
  toggleTestID?: string;
  onToggleAmounts?: () => void;
  onCreate: () => void;
}

export function FinanceHeaderActions({
  locale,
  showAmounts = false,
  canCreate,
  createLabel,
  createTestID,
  toggleTestID,
  onToggleAmounts,
  onCreate,
}: FinanceHeaderActionsProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  return (
    <View style={[styles.row, { gap: theme.space['1'] }]}>
      {onToggleAmounts && toggleTestID ? (
        <IconButton
          testID={toggleTestID}
          icon={showAmounts ? 'eye-off-outline' : 'eye-outline'}
          variant="surface"
          accessibilityLabel={
            showAmounts ? m.financeHideAmounts : m.financeShowAmounts
          }
          onPress={onToggleAmounts}
        />
      ) : null}
      {canCreate ? (
        <IconButton
          testID={createTestID}
          icon="add"
          variant="primary"
          accessibilityLabel={createLabel}
          onPress={onCreate}
        />
      ) : null}
    </View>
  );
}

export interface FinanceConfirmDialogsProps {
  locale: Locale;
  deleteVisible: boolean;
  deleteTitle: string;
  deleteDescription?: string;
  deleteLoading: boolean;
  deleteTestID: string;
  discardVisible: boolean;
  discardTestID: string;
  onConfirmDelete: () => void;
  onCancelDelete: () => void;
  onConfirmDiscard: () => void;
  onCancelDiscard: () => void;
}

export function FinanceConfirmDialogs({
  locale,
  deleteVisible,
  deleteTitle,
  deleteDescription,
  deleteLoading,
  deleteTestID,
  discardVisible,
  discardTestID,
  onConfirmDelete,
  onCancelDelete,
  onConfirmDiscard,
  onCancelDiscard,
}: FinanceConfirmDialogsProps) {
  const m = getMessages(locale);

  return (
    <>
      <Dialog
        visible={deleteVisible}
        title={deleteTitle}
        description={deleteDescription}
        confirmLabel={m.commonDelete}
        cancelLabel={m.commonCancel}
        destructive
        confirmLoading={deleteLoading}
        onConfirm={onConfirmDelete}
        onCancel={() => {
          if (!deleteLoading) onCancelDelete();
        }}
        testID={deleteTestID}
      />
      <Dialog
        visible={discardVisible}
        title={m.officeDiscardTitle}
        description={m.officeDiscardMessage}
        confirmLabel={m.guestDiscardAction}
        cancelLabel={m.commonCancel}
        destructive
        onConfirm={onConfirmDiscard}
        onCancel={onCancelDiscard}
        testID={discardTestID}
      />
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
});
