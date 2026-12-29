import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Banner,
  Button,
  EmptyState,
  IconButton,
  Screen,
  ScreenStateGate,
  Tabs,
  Text,
  useTheme,
  type ScreenStatus,
  type TabItem,
} from '../../ui';
import type {
  SheetEditorAccess,
  SheetEditorItem,
  SheetSavePayload,
  SheetSaveResult,
} from './editTypes';
import { formatCellA1 } from './sheetAddress';
import { SheetCellEditorSheet } from './SheetCellEditorSheet';
import {
  SheetConflictDialog,
  SheetDiscardDialog,
  SheetRenameDialog,
} from './SheetConflictDialog';
import { SheetFormulaBar } from './SheetFormulaBar';
import { SheetGridView } from './SheetGridView';
import { canAddWorksheet, getCellSource } from './sheetWorkbookModel';
import { useSheetEditorController } from './useSheetEditorController';

export interface SheetEditorScreenProps {
  /** Account + workspace key; changing it closes sheets/dialogs, drops drafts, and ignores late responses. */
  scopeKey: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  errorDescription?: string;
  locale?: Locale;
  item: SheetEditorItem | null;
  access: SheetEditorAccess;
  saving?: boolean;
  onSave?: (
    payload: SheetSavePayload
  ) => SheetSaveResult | Promise<SheetSaveResult>;
  onReload?: () => void | Promise<void>;
  onRename?: (title: string) => string | void | Promise<string | void>;
  onRetry?: () => void;
  onBack?: () => void;
  /** Optional deterministic id generator for tests. */
  generateSheetId?: () => string;
}

export function SheetEditorScreen({
  scopeKey,
  status,
  offline = false,
  errorBanner,
  errorDescription,
  locale = 'en',
  item,
  access,
  saving = false,
  onSave,
  onReload,
  onRename,
  onRetry,
  onBack,
  generateSheetId,
}: SheetEditorScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const ctrl = useSheetEditorController({
    scopeKey,
    status,
    locale,
    item,
    access,
    saving,
    onSave,
    onReload,
    onRename,
    onBack,
    generateSheetId,
  });

  const saveStateLabel = useMemo(() => {
    switch (ctrl.saveState) {
      case 'saving':
        return m.officeSaving;
      case 'dirty':
        return m.officeUnsaved;
      case 'error':
        return m.officeSaveFailed;
      case 'saved':
        return m.officeSaved;
    }
  }, [ctrl.saveState, m]);

  const tabItems = useMemo<readonly TabItem<string>[]>(
    () =>
      (ctrl.workbook?.sheets ?? []).map((sheet) => ({
        key: sheet.id,
        label: sheet.name,
      })),
    [ctrl.workbook?.sheets]
  );

  const selectedDisplay = ctrl.getDisplay(ctrl.selection);

  const screenTitle =
    ctrl.effectiveStatus === 'no-permission' ||
    ctrl.isUnsupported ||
    !ctrl.workbook
      ? m.officeSheetsTitle
      : ctrl.displayTitle || m.officeSheetsTitle;

  const canShowRename =
    ctrl.effectiveStatus === 'ready' &&
    access.canEdit &&
    !ctrl.isUnsupported &&
    item !== null &&
    Boolean(onRename);

  const canShowSave =
    ctrl.effectiveStatus === 'ready' &&
    !ctrl.isReadOnly &&
    item !== null &&
    Boolean(onSave);

  return (
    <Screen
      testID="sheet-editor-screen"
      title={screenTitle}
      onBack={onBack ? ctrl.handleBack : undefined}
      backLabel={m.navBack}
      headerRight={
        canShowRename || canShowSave ? (
          <View style={[styles.headerActions, { gap: theme.space['1'] }]}>
            {canShowRename ? (
              <IconButton
                testID="sheet-rename-button"
                icon="pencil-outline"
                accessibilityLabel={m.officeRename}
                disabled={ctrl.isSaving}
                onPress={ctrl.handleOpenRename}
              />
            ) : null}
            {canShowSave ? (
              <Button
                testID="sheet-save-button"
                label={m.officeSave}
                accessibilityLabel={saveStateLabel}
                variant={ctrl.isDirty ? 'primary' : 'outline'}
                size="sm"
                loading={ctrl.isSaving}
                disabled={
                  !ctrl.isDirty ||
                  ctrl.isSaving ||
                  ctrl.formulaRejection !== null
                }
                onPress={ctrl.handleSave}
              />
            ) : null}
          </View>
        ) : undefined
      }
    >
      <ScreenStateGate
        status={ctrl.effectiveStatus}
        offline={offline}
        hasSavedContent={ctrl.workbook !== null}
        errorBanner={errorBanner}
        emptyIcon="grid-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.officeUnsupportedTitle,
          emptyDescription: m.officeUnsupportedDescription,
          errorTitle: m.officeLoadErrorTitle,
          errorDescription: errorDescription ?? m.commonSomethingWentWrong,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        {ctrl.isUnsupported || !ctrl.workbook || !ctrl.activeSheet ? (
          <View style={styles.center}>
            <EmptyState
              testID="sheet-editor-unsupported"
              icon="grid-outline"
              title={m.officeUnsupportedTitle}
              description={
                item && item.kind === 'sheet'
                  ? m.officeUnsupportedDescription
                  : undefined
              }
            />
          </View>
        ) : (
          <View style={styles.flex}>
            <View
              style={[
                styles.statusBar,
                {
                  paddingHorizontal: theme.mobile.gutter,
                  paddingVertical: theme.space['1.5'],
                  gap: theme.space['2'],
                },
              ]}
            >
              {ctrl.isReadOnly ? (
                <Badge
                  testID="sheet-editor-readonly-badge"
                  label={m.officeReadOnly}
                  tone="neutral"
                />
              ) : (
                <Text
                  testID="sheet-editor-save-status"
                  accessibilityLiveRegion="polite"
                  variant="small"
                  tone={
                    ctrl.saveState === 'error'
                      ? 'destructive'
                      : ctrl.saveState === 'dirty'
                        ? 'default'
                        : 'muted'
                  }
                >
                  {saveStateLabel}
                </Text>
              )}

              {selectedDisplay.kind === 'unsupported' ? (
                <Badge
                  testID="sheet-editor-web-only"
                  label={m.sheetsFormulaWebOnly}
                  tone="orange"
                />
              ) : null}
            </View>

            {ctrl.saveErrorText ? (
              <View
                style={{
                  paddingHorizontal: theme.mobile.gutter,
                  paddingBottom: theme.space['1.5'],
                }}
              >
                <Banner
                  testID="sheet-editor-save-error"
                  tone="error"
                  title={ctrl.saveErrorText}
                />
              </View>
            ) : null}

            <SheetFormulaBar
              reference={formatCellA1(ctrl.selection)}
              value={ctrl.formulaText}
              readOnly={ctrl.isReadOnly}
              errorText={ctrl.formulaErrorText}
              locale={locale}
              onChangeText={ctrl.handleFormulaChange}
              onSubmit={ctrl.handleFormulaSubmit}
            />

            <SheetGridView
              scopeKey={scopeKey}
              sheetId={ctrl.activeSheet.id}
              sheetName={ctrl.activeSheet.name}
              columnCount={ctrl.activeSheet.columnCount}
              rowCount={ctrl.activeSheet.rowCount}
              selection={ctrl.selection}
              readOnly={ctrl.isReadOnly}
              getDisplay={ctrl.getDisplay}
              onSelect={ctrl.handleSelectCell}
              onActivate={ctrl.handleActivateCell}
            />

            <View
              style={[
                styles.tabsBar,
                {
                  paddingHorizontal: theme.mobile.gutter,
                  paddingVertical: theme.space['1.5'],
                  borderTopColor: theme.colors.border,
                  gap: theme.space['2'],
                },
              ]}
            >
              <View style={styles.flex} accessibilityLabel={m.sheetsTabList}>
                <Tabs<string>
                  testID="sheet-editor-tabs"
                  scrollable
                  value={ctrl.activeSheet.id}
                  onChange={ctrl.handleSelectTab}
                  items={tabItems}
                />
              </View>
              {!ctrl.isReadOnly && canAddWorksheet(ctrl.workbook) ? (
                <IconButton
                  testID="sheet-add-tab-button"
                  icon="add"
                  accessibilityLabel={m.sheetsAddSheet}
                  onPress={ctrl.handleAddSheet}
                />
              ) : null}
            </View>
          </View>
        )}
      </ScreenStateGate>

      {ctrl.effectiveStatus !== 'no-permission' ? (
        <>
          {ctrl.workbook && ctrl.activeSheet ? (
            <SheetCellEditorSheet
              scopeKey={scopeKey}
              workbookId={item?.id ?? ctrl.activeWorkbookId}
              sheetId={ctrl.activeSheet.id}
              cellAddress={formatCellA1(ctrl.cellEditorCell)}
              visible={ctrl.cellEditorOpen && !ctrl.isReadOnly}
              initialValue={getCellSource(
                ctrl.activeSheet,
                ctrl.cellEditorCell
              )}
              validateValue={ctrl.validateCellInSheet}
              locale={locale}
              onCommit={ctrl.handleCellSheetCommit}
              onClose={() => ctrl.setCellEditorOpen(false)}
            />
          ) : null}

          <SheetConflictDialog
            visible={ctrl.conflictOpen}
            loading={ctrl.isReloading}
            errorText={ctrl.reloadErrorText}
            locale={locale}
            onOpenLatest={ctrl.handleOpenLatest}
            onCancel={() => ctrl.setConflictOpen(false)}
          />

          <SheetDiscardDialog
            visible={ctrl.discardOpen}
            locale={locale}
            onDiscard={() => {
              ctrl.setDiscardOpen(false);
              onBack?.();
            }}
            onCancel={() => ctrl.setDiscardOpen(false)}
          />

          <SheetRenameDialog
            visible={ctrl.renameOpen}
            value={ctrl.renameDraft}
            loading={ctrl.isRenaming}
            errorText={ctrl.renameErrorText}
            locale={locale}
            onChangeText={(next) => {
              ctrl.setRenameDraft(next);
              if (ctrl.renameErrorText) ctrl.setRenameErrorText(null);
            }}
            onConfirm={ctrl.handleConfirmRename}
            onCancel={() => ctrl.setRenameOpen(false)}
          />
        </>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  center: {
    flex: 1,
    justifyContent: 'center',
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  statusBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  tabsBar: {
    flexDirection: 'row',
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
  },
});
