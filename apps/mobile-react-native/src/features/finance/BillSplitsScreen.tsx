import React, { useEffect, useState } from 'react';
import { RefreshControl, ScrollView } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Button,
  EmptyState,
  ListRow,
  Screen,
  ScreenStateGate,
  Section,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { FinanceHeaderActions } from './FinanceDialogs';
import { BillSplitCreateSheet } from './BillSplitCreateSheet';
import type {
  BillSplitCreatePayload,
  BillSplitDirectoryPerson,
  BillSplitLedger,
  BillSplitListItem,
} from './splitTypes';

export interface BillSplitsScreenProps {
  /** Required feature flag; when false nothing renders (no title, button or a11y label). */
  enabled: boolean;
  /** Required account + workspace scope key; resets sheets and drafts when changed. */
  scopeKey: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  errorDescription?: string;
  locale?: Locale;
  currency: string;
  minorDigits?: number;
  splits: readonly BillSplitListItem[];
  showAmounts?: boolean;
  /** Mirrors Flutter `create_transactions` permission. */
  canCreateTransaction?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
  onToggleAmounts?: () => void;
  onOpenSplit: (split: BillSplitListItem) => void;
  onSearchPeople?: (
    query: string
  ) => Promise<readonly BillSplitDirectoryPerson[]>;
  onPreviewSplit?: (
    payload: BillSplitCreatePayload
  ) => Promise<BillSplitLedger>;
  onCreateSplit?: (payload: BillSplitCreatePayload) => Promise<string | void>;
  describeError?: (error: unknown) => string | null | undefined;
  onRetry?: () => void;
  onBack?: () => void;
}

export function BillSplitsScreen({
  enabled,
  scopeKey,
  status,
  offline = false,
  errorBanner,
  errorDescription,
  locale = 'en',
  currency,
  minorDigits,
  splits,
  showAmounts = false,
  canCreateTransaction = false,
  refreshing = false,
  onRefresh,
  onToggleAmounts,
  onOpenSplit,
  onSearchPeople,
  onPreviewSplit,
  onCreateSplit,
  describeError,
  onRetry,
  onBack,
}: BillSplitsScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [createOpen, setCreateOpen] = useState(false);

  const isNoPermission = status === 'no-permission';
  const canCreate =
    !isNoPermission && canCreateTransaction && Boolean(onCreateSplit);

  useEffect(() => {
    setCreateOpen(false);
  }, [scopeKey, enabled]);

  useEffect(() => {
    if (!canCreate && createOpen) {
      setCreateOpen(false);
    }
  }, [canCreate, createOpen]);

  if (!enabled) return null;

  return (
    <Screen
      testID="bill-splits-screen"
      title={m.financeBillSplits}
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        isNoPermission ? undefined : (
          <FinanceHeaderActions
            locale={locale}
            showAmounts={showAmounts}
            canCreate={canCreate}
            createLabel={m.financeBillSplitNew}
            createTestID="bill-splits-header-create"
            toggleTestID="bill-splits-toggle-amounts"
            onToggleAmounts={onToggleAmounts}
            onCreate={() => setCreateOpen(true)}
          />
        )
      }
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={splits.length > 0}
        errorBanner={errorBanner}
        emptyIcon="receipt-outline"
        onRetry={onRetry}
        onEmptyAction={canCreate ? () => setCreateOpen(true) : undefined}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.financeBillSplitsEmpty,
          emptyActionLabel: canCreate ? m.financeBillSplitNew : undefined,
          errorTitle: m.financeBillSplitsUnavailable,
          errorDescription: errorDescription ?? m.homeSectionLoadFailed,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.financeNoAccessTitle,
          noPermissionDescription: m.financeNoAccessBody,
        }}
      >
        <ScrollView
          refreshControl={
            onRefresh ? (
              <RefreshControl
                refreshing={refreshing}
                onRefresh={onRefresh}
                tintColor={theme.colors.primary}
              />
            ) : undefined
          }
          contentContainerStyle={{
            paddingHorizontal: theme.mobile.gutter,
            paddingVertical: theme.space['3'],
            gap: theme.space['3'],
          }}
        >
          {canCreate ? (
            <Button
              testID="bill-splits-create-button"
              label={m.financeBillSplitNew}
              variant="primary"
              fullWidth
              onPress={() => setCreateOpen(true)}
            />
          ) : null}

          {splits.length === 0 ? (
            <EmptyState
              testID="bill-splits-empty-state"
              icon="receipt-outline"
              tone="blue"
              title={m.financeBillSplitsEmpty}
            />
          ) : (
            <Section>
              {splits.map((split, index) => (
                <ListRow
                  key={split.id}
                  testID={`bill-split-row-${split.id}`}
                  title={split.title}
                  leadingIcon="receipt-outline"
                  showChevron
                  divider={index < splits.length - 1}
                  onPress={() => onOpenSplit(split)}
                />
              ))}
            </Section>
          )}
        </ScrollView>
      </ScreenStateGate>

      <BillSplitCreateSheet
        enabled={enabled}
        scopeKey={scopeKey}
        visible={createOpen && canCreate}
        locale={locale}
        currency={currency}
        minorDigits={minorDigits}
        showAmounts={showAmounts}
        onSearchPeople={onSearchPeople}
        onPreviewSplit={onPreviewSplit}
        onCreateSplit={onCreateSplit}
        describeError={describeError}
        onClose={() => setCreateOpen(false)}
      />
    </Screen>
  );
}
