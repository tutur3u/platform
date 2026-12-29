import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  Card,
  EmptyState,
  ListRow,
  Screen,
  ScreenStateGate,
  useTheme,
  type BannerTone,
  type ScreenStatus,
} from '../../ui';
import {
  buildCheckpointWalletEntries,
  visibleCheckpointWallets,
} from './checkpointLogic';
import type {
  CheckpointBatchSavePayload,
  CheckpointDatePickerHandler,
  CheckpointErrorDescriber,
  CheckpointFieldErrorDescriber,
  CheckpointMutationOutcome,
  CheckpointReconcilePayload,
  CheckpointReviewTogglePayload,
  CheckpointSavePayload,
  CheckpointWalletEntry,
  CheckpointWalletFilter,
  CheckpointWalletSort,
  FinanceCheckpoint,
  FinanceCheckpointCategoryOption,
  FinanceCheckpointInterval,
  FinanceCheckpointWallet,
} from './checkpointTypes';
import {
  CheckpointWalletFilters,
  CheckpointWalletList,
} from './CheckpointWalletList';
import { FinanceHeaderActions } from './FinanceDialogs';
import { resolveErrorMessage } from './financeHelpers';
import { WalletCheckpointBatchSheet } from './WalletCheckpointBatchSheet';
import { WalletReconciliationPanel } from './WalletReconciliationPanel';

export interface FinanceCheckpointsScreenProps {
  /** Account + workspace scope key. Required so state resets on switch. */
  scopeKey: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  errorDescription?: string;
  locale?: Locale;
  wallets: readonly FinanceCheckpointWallet[];
  latestCheckpoints: readonly FinanceCheckpoint[];
  /** Optional deep-linked or selected wallet id for single-wallet checkpoint view. */
  selectedWalletId?: string | null;
  selectedWalletStatus?: ScreenStatus;
  selectedWalletCheckpoints?: readonly FinanceCheckpoint[];
  selectedWalletIntervals?: readonly FinanceCheckpointInterval[];
  selectedWalletErrorBanner?: string | null;
  selectedWalletErrorDescription?: string;
  categories?: readonly FinanceCheckpointCategoryOption[];
  categoriesLoading?: boolean;
  defaultCheckedAtIso?: string;
  showAmounts?: boolean;
  canCreateWallets?: boolean;
  canUpdateWallets?: boolean;
  canViewTransactions?: boolean;
  canCreateTransactions?: boolean;
  describeError?: CheckpointErrorDescriber;
  describeFieldErrors?: CheckpointFieldErrorDescriber;
  onPickCheckedDate?: CheckpointDatePickerHandler;
  onPickCheckedTime?: CheckpointDatePickerHandler;
  onPickCheckedAt?: CheckpointDatePickerHandler;
  onToggleAmounts?: () => void;
  onCreateWallet?: () => void;
  onOpenWallet?: (wallet: FinanceCheckpointWallet) => void;
  onOpenWalletDetail?: (wallet: FinanceCheckpointWallet) => void;
  onSetWalletArchived?: (
    wallet: FinanceCheckpointWallet,
    archived: boolean
  ) => void | Promise<void>;
  onSaveBatchCheckpoints?: (
    payload: CheckpointBatchSavePayload
  ) => void | Promise<void | CheckpointMutationOutcome>;
  onSaveCheckpoint?: (
    payload: CheckpointSavePayload
  ) => void | Promise<void | CheckpointMutationOutcome>;
  onDeleteCheckpoint?: (
    checkpoint: FinanceCheckpoint
  ) => void | Promise<void | CheckpointMutationOutcome>;
  onReconcileCheckpoint?: (
    payload: CheckpointReconcilePayload
  ) => void | Promise<void | CheckpointMutationOutcome>;
  onToggleReview?: (
    payload: CheckpointReviewTogglePayload
  ) => void | Promise<void | CheckpointMutationOutcome>;
  onRetry?: () => void;
  onRetrySelectedWallet?: () => void;
  onBack?: () => void;
}

interface OverviewFeedback {
  tone: BannerTone;
  message: string;
  undoWallet?: FinanceCheckpointWallet;
  undoArchived?: boolean;
}

export function FinanceCheckpointsScreen({
  scopeKey,
  status,
  offline = false,
  errorBanner,
  errorDescription,
  locale = 'en',
  wallets,
  latestCheckpoints,
  selectedWalletId = null,
  selectedWalletStatus = 'ready',
  selectedWalletCheckpoints = [],
  selectedWalletIntervals = [],
  selectedWalletErrorBanner = null,
  selectedWalletErrorDescription,
  categories = [],
  categoriesLoading = false,
  defaultCheckedAtIso,
  showAmounts = false,
  canCreateWallets = false,
  canUpdateWallets = false,
  canViewTransactions = false,
  canCreateTransactions = false,
  describeError,
  describeFieldErrors,
  onPickCheckedDate,
  onPickCheckedTime,
  onPickCheckedAt,
  onToggleAmounts,
  onCreateWallet,
  onOpenWallet,
  onOpenWalletDetail,
  onSetWalletArchived,
  onSaveBatchCheckpoints,
  onSaveCheckpoint,
  onDeleteCheckpoint,
  onReconcileCheckpoint,
  onToggleReview,
  onRetry,
  onRetrySelectedWallet,
  onBack,
}: FinanceCheckpointsScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [filter, setFilter] = useState<CheckpointWalletFilter>('all');
  const [sort, setSort] = useState<CheckpointWalletSort>('name');
  const [archivedOverrides, setArchivedOverrides] = useState<
    Record<string, string | null>
  >({});
  const [batchOpen, setBatchOpen] = useState(false);
  const [batchOpenedAtIso, setBatchOpenedAtIso] = useState<string>(
    () => defaultCheckedAtIso ?? new Date().toISOString()
  );
  const [feedback, setFeedback] = useState<OverviewFeedback | null>(null);

  const scopeEpochRef = useRef(0);
  const archivingWalletsRef = useRef<Set<string>>(new Set());
  const latestWalletsRef = useRef(wallets);
  latestWalletsRef.current = wallets;

  useEffect(() => {
    scopeEpochRef.current += 1;
    archivingWalletsRef.current.clear();
    setFilter('all');
    setSort('name');
    setArchivedOverrides({});
    setBatchOpen(false);
    setFeedback(null);
  }, [scopeKey, selectedWalletId]);

  useEffect(() => {
    setArchivedOverrides((prev) => {
      const keys = Object.keys(prev);
      if (keys.length === 0) return prev;
      let changed = false;
      const next = { ...prev };
      for (const walletId of keys) {
        if (archivingWalletsRef.current.has(walletId)) continue;
        const wallet = wallets.find((w) => w.id === walletId);
        if (
          !wallet ||
          Boolean(wallet.archivedAt) === (prev[walletId] !== null)
        ) {
          delete next[walletId];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [wallets]);

  const isNoPermission = status === 'no-permission';

  useEffect(() => {
    if ((isNoPermission || !canUpdateWallets) && batchOpen) {
      setBatchOpen(false);
    }
  }, [isNoPermission, canUpdateWallets, batchOpen]);

  const entries = useMemo(
    () =>
      buildCheckpointWalletEntries(
        wallets,
        latestCheckpoints,
        archivedOverrides
      ),
    [wallets, latestCheckpoints, archivedOverrides]
  );

  const selectedWallet = useMemo(
    () =>
      selectedWalletId
        ? (wallets.find((item) => item.id === selectedWalletId) ?? null)
        : null,
    [wallets, selectedWalletId]
  );

  const activeWallets = useMemo(
    () => entries.filter((entry) => !entry.isArchived).map((e) => e.wallet),
    [entries]
  );

  const visibleEntries = useMemo(
    () => visibleCheckpointWallets(entries, filter, sort),
    [entries, filter, sort]
  );

  const handleSetArchived = async (
    entry: CheckpointWalletEntry,
    archived: boolean,
    undoable = true
  ) => {
    if (!canUpdateWallets || isNoPermission || !onSetWalletArchived) return;
    const wallet = entry.wallet;
    if (undoable && archivingWalletsRef.current.has(wallet.id)) return;
    archivingWalletsRef.current.add(wallet.id);
    const walletName = wallet.name ?? m.financeWallet;
    const hadOverride = Object.prototype.hasOwnProperty.call(
      archivedOverrides,
      wallet.id
    );
    const previousOverride = archivedOverrides[wallet.id];
    const epoch = scopeEpochRef.current;

    setArchivedOverrides((prev) => ({
      ...prev,
      [wallet.id]: archived ? new Date().toISOString() : null,
    }));

    if (undoable) {
      setFeedback({
        tone: 'info',
        message: formatMessage(
          archived
            ? m.financeWalletArchivedToast
            : m.financeWalletRestoredToast,
          { wallet: walletName },
          locale
        ),
        undoWallet: wallet,
        undoArchived: !archived,
      });
    } else {
      setFeedback(null);
    }

    try {
      await onSetWalletArchived(wallet, archived);
    } catch (error: unknown) {
      if (scopeEpochRef.current !== epoch) return;
      setArchivedOverrides((prev) => {
        if (hadOverride && previousOverride !== undefined) {
          return { ...prev, [wallet.id]: previousOverride };
        }
        const next = { ...prev };
        delete next[wallet.id];
        return next;
      });
      setFeedback({
        tone: 'error',
        message: resolveErrorMessage(
          error,
          describeError,
          m.commonSomethingWentWrong
        ),
      });
    } finally {
      if (scopeEpochRef.current === epoch) {
        archivingWalletsRef.current.delete(wallet.id);
        setArchivedOverrides((prev) => {
          if (!Object.prototype.hasOwnProperty.call(prev, wallet.id)) {
            return prev;
          }
          const latest = latestWalletsRef.current.find(
            (item) => item.id === wallet.id
          );
          if (
            !latest ||
            Boolean(latest.archivedAt) === (prev[wallet.id] !== null)
          ) {
            const next = { ...prev };
            delete next[wallet.id];
            return next;
          }
          return prev;
        });
      }
    }
  };

  const handleSaveBatch = async (payload: CheckpointBatchSavePayload) => {
    if (!canUpdateWallets || isNoPermission || !onSaveBatchCheckpoints) return;
    const epoch = scopeEpochRef.current;
    const outcome = await onSaveBatchCheckpoints(payload);
    if (scopeEpochRef.current !== epoch) return;
    setFeedback(
      outcome === 'queued'
        ? { tone: 'info', message: m.offlineEditQueued }
        : outcome === 'failed'
          ? { tone: 'error', message: m.offlineEditFailed }
          : outcome === 'conflict'
            ? { tone: 'warning', message: m.offlineEditConflict }
            : { tone: 'success', message: m.financeCheckpointsBatchSaved }
    );
  };

  const isSelectedWalletNoPermission =
    selectedWallet !== null && selectedWalletStatus === 'no-permission';
  const isEffectiveNoPermission =
    isNoPermission || isSelectedWalletNoPermission;

  const canCreate =
    !isEffectiveNoPermission &&
    canCreateWallets &&
    selectedWallet === null &&
    Boolean(onCreateWallet);

  const canBatch =
    !isEffectiveNoPermission &&
    canUpdateWallets &&
    Boolean(onSaveBatchCheckpoints);

  const resolvedStatus: ScreenStatus =
    status === 'ready' && wallets.length === 0 ? 'empty' : status;

  return (
    <Screen
      title={m.financeCheckpointsShortLabel}
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        isEffectiveNoPermission ? undefined : (
          <FinanceHeaderActions
            locale={locale}
            showAmounts={showAmounts}
            canCreate={canCreate}
            createLabel={m.financeCreateWallet}
            createTestID="checkpoints-create-wallet"
            toggleTestID="checkpoints-toggle-amounts"
            onToggleAmounts={onToggleAmounts}
            onCreate={() => onCreateWallet?.()}
          />
        )
      }
    >
      <ScreenStateGate
        status={resolvedStatus}
        offline={offline}
        hasSavedContent={wallets.length > 0}
        errorBanner={errorBanner}
        emptyIcon="wallet-outline"
        onRetry={onRetry}
        onEmptyAction={canCreate ? onCreateWallet : undefined}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.financeCheckpointsNoWallets,
          emptyDescription: m.financeCheckpointsNoWalletsDetail,
          emptyActionLabel: canCreate ? m.financeCreateWallet : undefined,
          errorTitle: m.commonSomethingWentWrong,
          errorDescription,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.financeNoAccessTitle,
          noPermissionDescription: m.financeNoAccessBody,
        }}
      >
        <ScrollView
          contentContainerStyle={{
            paddingHorizontal: theme.mobile.gutter,
            paddingVertical: theme.space['4'],
            gap: theme.space['3'],
          }}
        >
          {feedback ? (
            <Banner
              testID="checkpoints-feedback-banner"
              tone={feedback.tone}
              title={feedback.message}
              actionLabel={
                feedback.undoWallet !== undefined ? m.financeUndo : undefined
              }
              onAction={
                feedback.undoWallet !== undefined &&
                feedback.undoArchived !== undefined
                  ? () => {
                      const targetWallet = feedback.undoWallet!;
                      const targetEntry = entries.find(
                        (e) => e.wallet.id === targetWallet.id
                      );
                      if (targetEntry) {
                        void handleSetArchived(
                          targetEntry,
                          feedback.undoArchived!,
                          false
                        );
                      }
                    }
                  : undefined
              }
            />
          ) : null}

          {selectedWallet ? (
            <View style={{ gap: theme.space['3'] }}>
              {!isSelectedWalletNoPermission ? (
                <Card padded={false}>
                  <ListRow
                    testID="checkpoint-selected-wallet-row"
                    title={selectedWallet.name ?? m.financeWallet}
                    leadingIcon="wallet-outline"
                    showChevron={Boolean(onOpenWalletDetail)}
                    onPress={
                      onOpenWalletDetail
                        ? () => onOpenWalletDetail(selectedWallet)
                        : undefined
                    }
                  />
                </Card>
              ) : null}
              <WalletReconciliationPanel
                scopeKey={scopeKey}
                status={selectedWalletStatus}
                offline={offline}
                errorBanner={selectedWalletErrorBanner}
                errorDescription={selectedWalletErrorDescription}
                locale={locale}
                wallet={selectedWallet}
                currency={selectedWallet.currency}
                checkpoints={selectedWalletCheckpoints}
                intervals={selectedWalletIntervals}
                categories={categories}
                categoriesLoading={categoriesLoading}
                defaultCheckedAtIso={defaultCheckedAtIso}
                showAmounts={showAmounts}
                canUpdateWallets={canUpdateWallets}
                canViewTransactions={canViewTransactions}
                canCreateTransactions={canCreateTransactions}
                describeError={describeError}
                describeFieldErrors={describeFieldErrors}
                onPickCheckedDate={onPickCheckedDate}
                onPickCheckedTime={onPickCheckedTime}
                onPickCheckedAt={onPickCheckedAt}
                onSaveCheckpoint={onSaveCheckpoint}
                onDeleteCheckpoint={onDeleteCheckpoint}
                onReconcileCheckpoint={onReconcileCheckpoint}
                onToggleReview={onToggleReview}
                onRetry={onRetrySelectedWallet ?? onRetry}
              />
            </View>
          ) : wallets.length === 0 ? (
            <EmptyState
              icon="wallet-outline"
              title={m.financeCheckpointsNoWallets}
              description={m.financeCheckpointsNoWalletsDetail}
              actionLabel={canCreate ? m.financeCreateWallet : undefined}
              onAction={canCreate ? onCreateWallet : undefined}
            />
          ) : (
            <View style={{ gap: theme.space['3'] }}>
              {canBatch ? (
                <Button
                  testID="checkpoint-batch-button"
                  label={m.financeCheckpointsBatchRecord}
                  icon="list-outline"
                  variant="primary"
                  disabled={activeWallets.length === 0}
                  onPress={() => {
                    setBatchOpenedAtIso(
                      defaultCheckedAtIso ?? new Date().toISOString()
                    );
                    setBatchOpen(true);
                  }}
                  fullWidth
                />
              ) : null}

              <CheckpointWalletFilters
                entries={entries}
                filter={filter}
                sort={sort}
                locale={locale}
                onFilterChange={setFilter}
                onSortChange={setSort}
              />

              <CheckpointWalletList
                entries={visibleEntries}
                showAmounts={showAmounts}
                locale={locale}
                canArchive={canUpdateWallets && Boolean(onSetWalletArchived)}
                onOpen={(entry) => onOpenWallet?.(entry.wallet)}
                onArchive={
                  canUpdateWallets && onSetWalletArchived
                    ? (entry, archived) => {
                        void handleSetArchived(entry, archived, true);
                      }
                    : undefined
                }
              />
            </View>
          )}
        </ScrollView>
      </ScreenStateGate>

      <WalletCheckpointBatchSheet
        scopeKey={scopeKey}
        visible={batchOpen}
        wallets={activeWallets}
        defaultCheckedAtIso={defaultCheckedAtIso ?? batchOpenedAtIso}
        showAmounts={showAmounts}
        locale={locale}
        describeError={describeError}
        describeFieldErrors={describeFieldErrors}
        onPickCheckedDate={onPickCheckedDate}
        onPickCheckedTime={onPickCheckedTime}
        onPickCheckedAt={onPickCheckedAt}
        onSave={handleSaveBatch}
        onClose={() => setBatchOpen(false)}
      />
    </Screen>
  );
}
