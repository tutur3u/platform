import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Card,
  EmptyState,
  Screen,
  ScreenStateGate,
  Tabs,
  Text,
  useTheme,
  type ScreenStatus,
  type TabItem,
} from '../../ui';
import type { OfficeSheetWorkbook } from './types';

export interface OfficeSheetReaderScreenProps {
  /** Account + workspace key; changing it resets active tab and cell selection. */
  scopeKey: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  workbook: OfficeSheetWorkbook | null;
  onBack?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
}

export function OfficeSheetReaderScreen({
  scopeKey,
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  workbook,
  onBack,
  onRetry,
  errorDescription,
}: OfficeSheetReaderScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const defaultSheetId =
    workbook?.activeSheetId ?? workbook?.sheets[0]?.id ?? '';
  const [selectedSheetId, setSelectedSheetId] = useState(defaultSheetId);
  const [selectedAddress, setSelectedAddress] = useState('A1');

  useEffect(() => {
    setSelectedSheetId(
      workbook?.activeSheetId ?? workbook?.sheets[0]?.id ?? ''
    );
    setSelectedAddress('A1');
  }, [scopeKey, workbook?.id]);

  const activeSheet = useMemo(() => {
    if (!workbook || workbook.sheets.length === 0) return null;
    return (
      workbook.sheets.find((s) => s.id === selectedSheetId) ??
      workbook.sheets[0]
    );
  }, [workbook, selectedSheetId]);

  const tabItems = useMemo<readonly TabItem<string>[]>(
    () =>
      (workbook?.sheets ?? []).map((sheet) => ({
        key: sheet.id,
        label: sheet.name,
      })),
    [workbook?.sheets]
  );

  const selectedCell = activeSheet?.cells[selectedAddress] ?? null;
  const screenTitle =
    status === 'no-permission'
      ? m.officeSheetsTitle
      : workbook?.title || m.officeSheetsTitle;

  return (
    <Screen title={screenTitle} onBack={onBack} backLabel={m.navBack}>
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={workbook !== null}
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
        {!workbook || !workbook.supported || !activeSheet ? (
          <View style={styles.center}>
            <EmptyState
              testID="sheet-reader-unsupported"
              icon="grid-outline"
              title={m.officeUnsupportedTitle}
              description={
                workbook ? m.officeUnsupportedDescription : undefined
              }
            />
          </View>
        ) : (
          <View style={styles.flex}>
            <View
              style={{
                paddingHorizontal: theme.mobile.gutter,
                paddingVertical: theme.space['2'],
                gap: theme.space['2'],
              }}
            >
              <View style={[styles.rowBetween, { gap: theme.space['2'] }]}>
                <Badge
                  testID="sheet-reader-readonly-badge"
                  label={m.officeReadOnly}
                  tone="neutral"
                />
                {selectedCell?.kind === 'unsupported' ? (
                  <Badge
                    testID="sheet-reader-web-only"
                    label={m.sheetsFormulaWebOnly}
                    tone="orange"
                  />
                ) : null}
              </View>

              <Card testID="sheet-reader-formula-bar">
                <View style={[styles.row, { gap: theme.space['2'] }]}>
                  <Text
                    testID="sheet-reader-address"
                    variant="numeric"
                    tone="primary"
                    accessibilityLabel={`${m.sheetsNameBox}: ${selectedAddress}`}
                  >
                    {selectedAddress}
                  </Text>
                  <Text
                    testID="sheet-reader-source"
                    variant="body"
                    tone={selectedCell ? 'default' : 'muted'}
                    numberOfLines={2}
                    style={styles.flex}
                  >
                    {selectedCell ? selectedCell.rawSource : m.sheetsFormula}
                  </Text>
                </View>
              </Card>
            </View>

            <ScrollView style={styles.flex}>
              <ScrollView
                horizontal
                contentContainerStyle={{
                  paddingHorizontal: theme.mobile.gutter,
                  paddingBottom: theme.space['4'],
                }}
              >
                <View
                  style={[styles.grid, { borderColor: theme.colors.border }]}
                >
                  <View style={styles.gridRow}>
                    <View
                      style={[
                        styles.rowHeaderCell,
                        {
                          backgroundColor: theme.colors.surface,
                          borderColor: theme.colors.border,
                        },
                      ]}
                    />
                    {activeSheet.columns.map((col) => (
                      <View
                        key={col}
                        style={[
                          styles.colHeaderCell,
                          {
                            backgroundColor: theme.colors.surface,
                            borderColor: theme.colors.border,
                          },
                        ]}
                      >
                        <Text variant="label" tone="muted" align="center">
                          {col}
                        </Text>
                      </View>
                    ))}
                  </View>

                  {activeSheet.rowNumbers.map((rowNum) => (
                    <View key={rowNum} style={styles.gridRow}>
                      <View
                        style={[
                          styles.rowHeaderCell,
                          {
                            backgroundColor: theme.colors.surface,
                            borderColor: theme.colors.border,
                          },
                        ]}
                      >
                        <Text variant="numeric" tone="muted" align="center">
                          {String(rowNum)}
                        </Text>
                      </View>
                      {activeSheet.columns.map((col) => {
                        const address = `${col}${rowNum}`;
                        const cell = activeSheet.cells[address];
                        const isSelected = address === selectedAddress;
                        return (
                          <Pressable
                            key={address}
                            testID={`sheet-cell-${address}`}
                            accessibilityRole="button"
                            accessibilityLabel={`${address}: ${cell?.displayText ?? ''}`}
                            accessibilityState={{ selected: isSelected }}
                            onPress={() => setSelectedAddress(address)}
                            style={[
                              styles.dataCell,
                              {
                                minHeight: theme.mobile.touchTarget,
                                borderColor: isSelected
                                  ? theme.colors.primary
                                  : theme.colors.border,
                                borderWidth: isSelected
                                  ? 2
                                  : StyleSheet.hairlineWidth,
                              },
                            ]}
                          >
                            <Text
                              variant={
                                cell?.kind === 'number' ? 'numeric' : 'body'
                              }
                              tone={
                                cell?.kind === 'error'
                                  ? 'destructive'
                                  : cell?.kind === 'unsupported'
                                    ? 'muted'
                                    : 'default'
                              }
                              align={cell?.kind === 'number' ? 'right' : 'left'}
                              numberOfLines={1}
                            >
                              {cell?.displayText ?? ''}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  ))}
                </View>
              </ScrollView>
            </ScrollView>

            {tabItems.length > 0 ? (
              <View
                style={{
                  paddingHorizontal: theme.mobile.gutter,
                  paddingVertical: theme.space['2'],
                  borderTopWidth: StyleSheet.hairlineWidth,
                  borderTopColor: theme.colors.border,
                }}
              >
                <Tabs<string>
                  testID="sheet-reader-tabs"
                  scrollable
                  value={activeSheet.id}
                  onChange={(nextId) => {
                    setSelectedSheetId(nextId);
                    setSelectedAddress('A1');
                  }}
                  items={tabItems}
                />
              </View>
            ) : null}
          </View>
        )}
      </ScreenStateGate>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  center: { flex: 1, justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center' },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  grid: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderLeftWidth: StyleSheet.hairlineWidth,
  },
  gridRow: { flexDirection: 'row' },
  rowHeaderCell: {
    width: 48,
    minHeight: 44,
    justifyContent: 'center',
    borderRightWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  colHeaderCell: {
    width: 104,
    minHeight: 36,
    justifyContent: 'center',
    borderRightWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  dataCell: {
    width: 104,
    paddingHorizontal: 8,
    justifyContent: 'center',
  },
});
