import React, { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { Badge, Button, Sheet, TextField, useTheme } from '../../ui';
import type { SheetEditRejection } from './editTypes';

export function formatSheetLimitRejection(
  rejection: SheetEditRejection | null,
  locale: Locale = 'en'
): string | null {
  if (!rejection) return null;
  const m = getMessages(locale);
  switch (rejection.kind) {
    case 'cell-too-long':
      return formatMessage(
        m.sheetsCellLimitLength,
        { max: rejection.maxChars },
        locale
      );
    case 'max-cells':
      return formatMessage(
        m.sheetsCellLimitCount,
        { max: rejection.maxCells },
        locale
      );
    case 'out-of-bounds':
      return formatMessage(
        m.sheetsCellLimitBounds,
        { columns: rejection.maxColumns, rows: rejection.maxRows },
        locale
      );
    case 'max-sheets':
      return null;
  }
}

export interface SheetCellEditorSheetProps {
  /** Account + workspace key; changing it resets the draft and touched state. */
  scopeKey: string;
  workbookId: string;
  sheetId: string;
  /** Canonical A1 cell reference such as `B3`. */
  cellAddress: string;
  visible: boolean;
  /** Raw cell text stored in the sheet (never pre-formatted or evaluated). */
  initialValue: string;
  /** Validates server limits (text length, cell count, row/column bounds) at the cell. */
  validateValue?: (draft: string) => SheetEditRejection | null;
  locale?: Locale;
  onCommit: (nextValue: string) => void;
  onClose: () => void;
}

export function SheetCellEditorSheet({
  scopeKey,
  workbookId,
  sheetId,
  cellAddress,
  visible,
  initialValue,
  validateValue,
  locale = 'en',
  onCommit,
  onClose,
}: SheetCellEditorSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const identity = `${scopeKey}:${workbookId}:${sheetId}:${cellAddress}`;
  const scopeWorkbookIdentity = `${scopeKey}:${workbookId}`;
  const lastIdentityRef = useRef(identity);
  const lastScopeWorkbookRef = useRef(scopeWorkbookIdentity);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const touchedRef = useRef(false);
  const [draft, setDraft] = useState(initialValue);

  useEffect(() => {
    const scopeWorkbookChanged =
      lastScopeWorkbookRef.current !== scopeWorkbookIdentity;
    const identityChanged = lastIdentityRef.current !== identity;
    lastScopeWorkbookRef.current = scopeWorkbookIdentity;
    lastIdentityRef.current = identity;

    if (scopeWorkbookChanged) {
      touchedRef.current = false;
      setDraft(initialValue);
      if (visible) {
        onCloseRef.current();
      }
      return;
    }

    if (identityChanged || !visible) {
      touchedRef.current = false;
      setDraft(initialValue);
      return;
    }
    if (!touchedRef.current) {
      setDraft(initialValue);
    }
  }, [identity, scopeWorkbookIdentity, visible, initialValue]);

  const rejection = useMemo(
    () => (validateValue ? validateValue(draft) : null),
    [validateValue, draft]
  );

  const errorText = formatSheetLimitRejection(rejection, locale);

  const handleChangeText = (next: string) => {
    touchedRef.current = true;
    setDraft(next);
  };

  const handleSave = () => {
    if (rejection !== null) return;
    onCommit(draft);
  };

  return (
    <Sheet
      testID="sheet-cell-editor-sheet"
      visible={visible}
      onClose={onClose}
      title={m.sheetsCellEditor}
      closeLabel={m.commonClose}
      footer={
        <View style={[styles.actions, { gap: theme.space['2'] }]}>
          <Button
            testID="sheet-cell-editor-cancel"
            label={m.commonCancel}
            variant="outline"
            onPress={onClose}
            style={styles.actionButton}
          />
          <Button
            testID="sheet-cell-editor-save"
            label={m.commonSave}
            variant="primary"
            disabled={rejection !== null}
            onPress={handleSave}
            style={styles.actionButton}
          />
        </View>
      }
    >
      <View style={{ gap: theme.space['3'], paddingBottom: theme.space['2'] }}>
        <Badge
          testID="sheet-cell-editor-ref"
          label={cellAddress}
          tone="primary"
        />
        <TextField
          testID="sheet-cell-editor-input"
          label={m.sheetsFormula}
          placeholder={m.sheetsFormulaPlaceholder}
          value={draft}
          onChangeText={handleChangeText}
          autoCapitalize="none"
          autoCorrect={false}
          autoFocus
          returnKeyType="done"
          onSubmitEditing={handleSave}
          errorText={errorText ?? undefined}
        />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  actions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
  actionButton: {
    flex: 1,
  },
});
