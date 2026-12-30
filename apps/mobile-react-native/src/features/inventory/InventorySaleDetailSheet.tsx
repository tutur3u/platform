import React, { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  Dialog,
  EmptyState,
  ErrorState,
  Sheet,
  SkeletonRows,
  useSubmitLock,
  useTheme,
} from '../../ui';
import { InventorySaleDetailBody } from './InventorySaleDetailBody';
import {
  describeSaleMutationError,
  formatExactMoney,
  isFinishedInventorySale,
  isScheduledSaleReadOnly,
  normalizeIsoCurrency,
} from './partsLogic';
import type {
  InventorySaleDetail,
  InventorySaleDetailState,
  InventorySalesPeriodOption,
} from './partsTypes';

export interface InventorySaleDetailSheetProps {
  visible: boolean;
  /** Required account + workspace scope key; resets dialogs and closes on change. */
  scopeKey: string;
  saleId: string | null;
  state: InventorySaleDetailState;
  sale: InventorySaleDetail | null;
  /** Explicit sale currency override when the detail payload omits currency. */
  currency?: string | null;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  showAmounts?: boolean;
  canUpdateSales?: boolean;
  canDeleteSales?: boolean;
  salesPeriods?: readonly InventorySalesPeriodOption[];
  periodsAvailable?: boolean;
  onClose: () => void;
  onRetry?: () => void | Promise<void>;
  onEditSale?: (sale: InventorySaleDetail) => void | Promise<void>;
  onDeleteSale?: (sale: InventorySaleDetail) => void | Promise<void>;
  onDeleteError?: (error: unknown) => void;
}

export function InventorySaleDetailSheet({
  visible,
  scopeKey,
  saleId,
  state,
  sale,
  currency,
  offline = false,
  errorBanner,
  locale = 'en',
  showAmounts = true,
  canUpdateSales = false,
  canDeleteSales = false,
  salesPeriods,
  periodsAvailable = true,
  onClose,
  onRetry,
  onEditSale,
  onDeleteSale,
  onDeleteError,
}: InventorySaleDetailSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [confirmDelete, setConfirmDelete] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [deleteDialogError, setDeleteDialogError] = useState<string | null>(
    null
  );

  const prevScopeRef = useRef(scopeKey);
  const scopeVersionRef = useRef(0);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (prevScopeRef.current !== scopeKey) {
      prevScopeRef.current = scopeKey;
      scopeVersionRef.current += 1;
      setConfirmDelete(false);
      setActionError(null);
      setDeleteDialogError(null);
      if (visible) {
        onCloseRef.current();
      }
    }
  }, [scopeKey, visible]);

  useEffect(() => {
    scopeVersionRef.current += 1;
    setConfirmDelete(false);
    setActionError(null);
    setDeleteDialogError(null);
  }, [saleId, visible]);

  useEffect(() => {
    if (!canDeleteSales) {
      setConfirmDelete(false);
      setDeleteDialogError(null);
    }
  }, [canDeleteSales]);

  const deleteVersionRef = useRef(0);
  const editVersionRef = useRef(0);

  const { isLocked: isDeleting, run: runDelete } = useSubmitLock({
    onError: (error) => {
      if (deleteVersionRef.current !== scopeVersionRef.current) return;
      setDeleteDialogError(describeSaleMutationError(error, m));
      onDeleteError?.(error);
    },
  });

  const { isLocked: isEditing, run: runEdit } = useSubmitLock({
    onError: (error) => {
      if (editVersionRef.current !== scopeVersionRef.current) return;
      setActionError(describeSaleMutationError(error, m));
    },
  });

  const isBusy = isDeleting || isEditing;
  const isNoPermission = state === 'no-permission';
  const isUnavailable = state === 'not-found' || state === 'deleted-locally';
  const matchedSale =
    saleId !== null && sale !== null && sale.id === saleId ? sale : null;
  const isNonFinishedSale =
    matchedSale !== null && !isFinishedInventorySale(matchedSale);
  const authorizedSale =
    !isNoPermission &&
    !isUnavailable &&
    matchedSale !== null &&
    isFinishedInventorySale(matchedSale)
      ? matchedSale
      : null;

  const resolvedCurrency = useMemo(
    () => normalizeIsoCurrency(currency ?? authorizedSale?.currency ?? null),
    [authorizedSale?.currency, currency]
  );

  const scheduledReadOnly = useMemo(
    () =>
      authorizedSale !== null &&
      isScheduledSaleReadOnly(authorizedSale, salesPeriods, periodsAvailable),
    [authorizedSale, periodsAvailable, salesPeriods]
  );

  const saleTitle =
    authorizedSale?.notice?.trim() || m.inventorySalesFallbackTitle;

  const sheetTitle = isNoPermission
    ? m.inventorySalesLabel
    : authorizedSale
      ? saleTitle
      : state === 'error'
        ? m.commonSomethingWentWrong
        : m.inventorySalesLabel;

  const showEditAction =
    authorizedSale !== null &&
    canUpdateSales &&
    Boolean(onEditSale) &&
    !scheduledReadOnly &&
    !authorizedSale.pendingCreate &&
    !authorizedSale.pendingDelete;

  const showDeleteAction =
    authorizedSale !== null &&
    canDeleteSales &&
    Boolean(onDeleteSale) &&
    !authorizedSale.pendingDelete;

  const deleteAmountLabel = useMemo(() => {
    if (!authorizedSale) return '';
    if (authorizedSale.pendingCreate) return m.offlineEditQueued;
    if (!showAmounts) return m.financeHiddenAmount;
    return formatExactMoney(authorizedSale.paidAmount, resolvedCurrency, {
      locale,
      showAmounts: true,
      hiddenLabel: m.financeHiddenAmount,
      unreadableLabel: m.financeUnreadableAmount,
      unknownCurrencyLabel: m.inventoryStockHealthUnknown,
    }).text;
  }, [
    authorizedSale,
    locale,
    m.financeHiddenAmount,
    m.financeUnreadableAmount,
    m.inventoryStockHealthUnknown,
    m.offlineEditQueued,
    resolvedCurrency,
    showAmounts,
  ]);

  const hasStockLines =
    authorizedSale !== null &&
    (authorizedSale.lines.length > 0 || authorizedSale.itemsCount > 0);

  const deleteConfirmDescription = authorizedSale
    ? formatMessage(
        hasStockLines
          ? m.inventorySalesDeleteConfirmDetail
          : m.inventorySalesDeleteConfirmNoStock,
        {
          name: saleTitle,
          amount: deleteAmountLabel,
        },
        locale
      )
    : undefined;

  const handleEditPress = () => {
    if (
      !authorizedSale ||
      !onEditSale ||
      !canUpdateSales ||
      scheduledReadOnly
    ) {
      return;
    }
    runEdit(async () => {
      const capturedVersion = scopeVersionRef.current;
      editVersionRef.current = capturedVersion;
      setActionError(null);
      await onEditSale(authorizedSale);
      if (scopeVersionRef.current !== capturedVersion) return;
    });
  };

  const handleConfirmDelete = () => {
    if (!authorizedSale || !onDeleteSale || !canDeleteSales) return;
    runDelete(async () => {
      const capturedVersion = scopeVersionRef.current;
      deleteVersionRef.current = capturedVersion;
      setDeleteDialogError(null);
      await onDeleteSale(authorizedSale);
      if (scopeVersionRef.current !== capturedVersion) return;
      setConfirmDelete(false);
      onCloseRef.current();
    });
  };

  const renderContent = () => {
    if (isNoPermission) {
      return (
        <EmptyState
          icon="lock-closed-outline"
          tone="gray"
          title={m.screenNoPermissionTitle}
          description={m.screenNoPermissionDescription}
          testID="inventory-sale-detail-no-permission"
        />
      );
    }

    if (state === 'not-found') {
      return (
        <EmptyState
          icon="receipt-outline"
          tone="gray"
          title={m.inventorySaleNotFound}
          testID="inventory-sale-detail-not-found"
        />
      );
    }

    if (state === 'deleted-locally') {
      return (
        <EmptyState
          icon="trash-outline"
          tone="gray"
          title={m.inventorySaleRemovedLocally}
          testID="inventory-sale-detail-deleted-locally"
        />
      );
    }

    if (authorizedSale === null && state === 'loading') {
      return (
        <SkeletonRows
          count={4}
          loadingLabel={m.commonLoading}
          testID="inventory-sale-detail-loading"
        />
      );
    }

    if (authorizedSale === null) {
      if (offline) {
        return (
          <EmptyState
            icon="cloud-offline-outline"
            tone="orange"
            title={m.screenOfflineTitle}
            description={m.screenOfflineDescription}
            actionLabel={onRetry ? m.commonRetry : undefined}
            onAction={onRetry ? () => void onRetry() : undefined}
            testID="inventory-sale-detail-offline"
          />
        );
      }
      return (
        <ErrorState
          title={m.commonSomethingWentWrong}
          description={errorBanner ?? undefined}
          retryLabel={onRetry ? m.commonRetry : undefined}
          onRetry={onRetry ? () => void onRetry() : undefined}
          testID="inventory-sale-detail-error"
        />
      );
    }

    return (
      <View style={{ gap: theme.space['3'] }}>
        {offline ? (
          <Banner
            tone="offline"
            title={m.screenOfflineTitle}
            description={m.screenOfflineDescription}
            actionLabel={onRetry ? m.commonRetry : undefined}
            onAction={onRetry ? () => void onRetry() : undefined}
            testID="inventory-sale-detail-offline-banner"
          />
        ) : null}

        {errorBanner ? (
          <Banner
            tone="warning"
            title={errorBanner}
            actionLabel={onRetry ? m.commonRetry : undefined}
            onAction={onRetry ? () => void onRetry() : undefined}
            testID="inventory-sale-detail-refresh-warning"
          />
        ) : null}

        {actionError ? (
          <Banner
            tone="error"
            title={actionError}
            testID="inventory-sale-detail-action-error"
          />
        ) : null}

        <InventorySaleDetailBody
          sale={authorizedSale}
          currency={resolvedCurrency}
          locale={locale}
          showAmounts={showAmounts}
          isScheduledReadOnly={scheduledReadOnly}
        />
      </View>
    );
  };

  const renderFooter = () => {
    if (isNoPermission) return undefined;
    if (authorizedSale === null) {
      return (
        <View style={[styles.footerRow, { gap: theme.space['2'] }]}>
          <Button
            label={m.commonCancel}
            variant="outline"
            onPress={onClose}
            style={styles.footerButton}
            testID="inventory-sale-detail-close"
          />
          {state === 'error' && onRetry ? (
            <Button
              label={m.commonRetry}
              variant="primary"
              onPress={() => void onRetry()}
              style={styles.footerButton}
              testID="inventory-sale-detail-retry"
            />
          ) : null}
        </View>
      );
    }

    return (
      <View style={[styles.footerRow, { gap: theme.space['2'] }]}>
        <Button
          label={m.commonCancel}
          variant="outline"
          disabled={isBusy}
          onPress={onClose}
          style={styles.footerButton}
          testID="inventory-sale-detail-close"
        />
        {showEditAction ? (
          <Button
            label={m.inventorySalesEdit}
            variant="secondary"
            loading={isEditing}
            disabled={isBusy}
            onPress={handleEditPress}
            style={styles.footerButton}
            testID="inventory-sale-detail-edit"
          />
        ) : null}
        {showDeleteAction ? (
          <Button
            label={m.inventorySalesDelete}
            variant="destructive"
            disabled={isBusy}
            onPress={() => {
              setDeleteDialogError(null);
              setConfirmDelete(true);
            }}
            style={styles.footerButton}
            testID="inventory-sale-detail-delete"
          />
        ) : null}
      </View>
    );
  };

  const sheetVisible = visible && !isNonFinishedSale;

  return (
    <>
      <Sheet
        visible={sheetVisible}
        onClose={onClose}
        title={sheetTitle}
        closeLabel={m.commonClose}
        dismissDisabled={isBusy}
        footer={renderFooter()}
        testID="inventory-sale-detail-sheet"
      >
        {renderContent()}
      </Sheet>

      <Dialog
        visible={sheetVisible && confirmDelete && showDeleteAction}
        title={m.inventorySalesDelete}
        description={deleteConfirmDescription}
        confirmLabel={m.inventorySalesDelete}
        cancelLabel={m.commonCancel}
        destructive
        confirmLoading={isDeleting}
        onCancel={() => {
          if (!isDeleting) {
            setConfirmDelete(false);
            setDeleteDialogError(null);
          }
        }}
        onConfirm={handleConfirmDelete}
        testID="inventory-sale-delete-dialog"
      >
        {deleteDialogError ? (
          <Banner
            tone="error"
            title={deleteDialogError}
            testID="inventory-sale-delete-error"
          />
        ) : null}
      </Dialog>
    </>
  );
}

const styles = StyleSheet.create({
  footerRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  footerButton: {
    flexGrow: 1,
    flexBasis: '30%',
  },
});
