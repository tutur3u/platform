import React, { useEffect, useMemo, useRef, useState } from 'react';
import { type RefreshControlProps, ScrollView } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { toAmountInputText } from '../../logic/finance/amountExpression';
import {
  Banner,
  EmptyState,
  Screen,
  ScreenStateGate,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
  type SelectOption,
} from '../../ui';
import {
  FinanceBudgetCard,
  FinanceMonthlyBudgetSummaryCard,
} from './FinanceBudgetCard';
import { FinanceBudgetSheet, type BudgetFormDraft } from './FinanceBudgetSheet';
import { FinanceConfirmDialogs, FinanceHeaderActions } from './FinanceDialogs';
import {
  defaultMonthStartIso,
  isEndDateValid,
  localeSeparators,
  normalizeIsoDate,
  parseFinanceAmount,
  parseFinanceRate,
  resolveErrorMessage,
  useScopedDraft,
} from './financeHelpers';
import type {
  FinanceBudgetItem,
  FinanceBudgetPeriod,
  FinanceBudgetSavePayload,
  FinanceMonthlyBudgetSummary,
  FinanceSelectOption,
} from './types';

export interface FinanceBudgetsScreenProps {
  scopeKey?: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  currency: string;
  todayIso?: string;
  monthlySummaries?: readonly FinanceMonthlyBudgetSummary[];
  budgets: readonly FinanceBudgetItem[];
  wallets?: readonly FinanceSelectOption[];
  categories?: readonly FinanceSelectOption[];
  showAmounts?: boolean;
  canManage?: boolean;
  describeError?: (error: unknown) => string | null | undefined;
  onToggleAmounts?: () => void;
  onSaveBudget?: (payload: FinanceBudgetSavePayload) => void | Promise<void>;
  onDeleteBudget?: (budgetId: string) => void | Promise<void>;
  onPickStartDate?: (current: string | null) => Promise<string | null> | void;
  onPickEndDate?: (current: string | null) => Promise<string | null> | void;
  onBack?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
  /** Pull to refresh. */
  refreshControl?: React.ReactElement<RefreshControlProps>;
}

const ALL_VALUE = '__all__';

export function FinanceBudgetsScreen({
  scopeKey = 'default',
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  currency,
  todayIso,
  monthlySummaries = [],
  budgets,
  wallets = [],
  categories = [],
  showAmounts = false,
  canManage = true,
  describeError,
  onToggleAmounts,
  onSaveBudget,
  onDeleteBudget,
  onPickStartDate,
  onPickEndDate,
  onBack,
  onRetry,
  errorDescription,
  refreshControl,
}: FinanceBudgetsScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingSnapshot, setEditingSnapshot] =
    useState<FinanceBudgetItem | null>(null);
  const [deletingBudget, setDeletingBudget] =
    useState<FinanceBudgetItem | null>(null);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const [errors, setErrors] = useState({
    name: null as string | null,
    amount: null as string | null,
    endDate: null as string | null,
    threshold: null as string | null,
    form: null as string | null,
    action: null as string | null,
  });

  const scopeEpochRef = useRef(0);
  const defaultStartIso = useMemo(
    () => defaultMonthStartIso(todayIso),
    [todayIso]
  );

  useEffect(() => {
    scopeEpochRef.current += 1;
    setSheetOpen(false);
    setEditingId(null);
    setEditingSnapshot(null);
    setDeletingBudget(null);
    setConfirmDiscardOpen(false);
    setErrors({
      name: null,
      amount: null,
      endDate: null,
      threshold: null,
      form: null,
      action: null,
    });
  }, [scopeKey]);

  const editingBudget = useMemo(
    () =>
      editingId
        ? (budgets.find((item) => item.id === editingId) ?? editingSnapshot)
        : null,
    [budgets, editingId, editingSnapshot]
  );
  const activeCurrency = editingBudget?.currency ?? currency;
  const { decimal } = localeSeparators(locale);

  const sourceDraft = useMemo<BudgetFormDraft>(
    () =>
      editingBudget
        ? {
            name: editingBudget.name,
            description: editingBudget.description ?? '',
            limitAmount: toAmountInputText(editingBudget.limitRaw, decimal),
            period: editingBudget.period,
            walletId: editingBudget.walletId ?? ALL_VALUE,
            categoryId: editingBudget.categoryId ?? ALL_VALUE,
            startDate:
              normalizeIsoDate(editingBudget.startDate) ?? defaultStartIso,
            endDate: normalizeIsoDate(editingBudget.endDate),
            alertThreshold:
              editingBudget.alertThresholdPercent !== undefined &&
              editingBudget.alertThresholdPercent !== null
                ? String(Math.round(editingBudget.alertThresholdPercent))
                : '80',
          }
        : {
            name: '',
            description: '',
            limitAmount: '',
            period: 'monthly',
            walletId: ALL_VALUE,
            categoryId: ALL_VALUE,
            startDate: defaultStartIso,
            endDate: null,
            alertThreshold: '80',
          },
    [editingBudget, defaultStartIso, decimal]
  );

  const draft = useScopedDraft({
    source: sourceDraft,
    ready: sheetOpen,
    identity: `${scopeKey}:${sheetOpen ? (editingId ?? 'new-budget') : 'closed'}`,
  });
  const latestValuesRef = useRef(draft.values);
  latestValuesRef.current = draft.values;

  const saveLock = useSubmitLock({
    onError: (err) =>
      setErrors((prev) => ({
        ...prev,
        form: resolveErrorMessage(
          err,
          describeError,
          m.financeBudgetSaveFailed
        ),
      })),
  });
  const deleteLock = useSubmitLock({
    onError: (err) => {
      setDeletingBudget(null);
      setErrors((prev) => ({
        ...prev,
        action: resolveErrorMessage(
          err,
          describeError,
          m.financeBudgetDeleteFailed
        ),
      }));
    },
  });

  const isNoPermission = status === 'no-permission';

  useEffect(() => {
    if ((!canManage || isNoPermission) && sheetOpen) setSheetOpen(false);
    if ((!canManage || isNoPermission) && deletingBudget)
      setDeletingBudget(null);
  }, [canManage, isNoPermission, sheetOpen, deletingBudget]);

  const periodOptions = useMemo<readonly SelectOption<FinanceBudgetPeriod>[]>(
    () => [
      { value: 'monthly', label: m.financeBudgetMonthly },
      { value: 'yearly', label: m.financeBudgetYearly },
      { value: 'custom', label: m.financeBudgetCustom },
    ],
    [m]
  );
  const walletOptions = useMemo<readonly SelectOption<string>[]>(
    () => [
      { value: ALL_VALUE, label: m.financeAllWallets },
      ...wallets.map((w) => ({ value: w.id, label: w.label })),
    ],
    [wallets, m.financeAllWallets]
  );
  const categoryOptions = useMemo<readonly SelectOption<string>[]>(
    () => [
      { value: ALL_VALUE, label: m.financeAllCategories },
      ...categories.map((c) => ({ value: c.id, label: c.label })),
    ],
    [categories, m.financeAllCategories]
  );

  const clearFormErrors = () =>
    setErrors((prev) => ({
      ...prev,
      name: null,
      amount: null,
      endDate: null,
      threshold: null,
      form: null,
    }));

  const openCreate = () => {
    if (!canManage || isNoPermission) return;
    setEditingId(null);
    setEditingSnapshot(null);
    clearFormErrors();
    setSheetOpen(true);
  };

  const openEdit = (budget: FinanceBudgetItem) => {
    if (!canManage || isNoPermission) return;
    setEditingId(budget.id);
    setEditingSnapshot(budget);
    clearFormErrors();
    setSheetOpen(true);
  };

  const handleCloseSheet = () => {
    if (saveLock.isLocked) return;
    if (draft.isDirty) {
      setConfirmDiscardOpen(true);
      return;
    }
    setSheetOpen(false);
  };

  const handleSave = () => {
    if (!canManage || isNoPermission || !onSaveBudget) return;
    const submitted = latestValuesRef.current;
    const trimmedName = submitted.name.trim();
    const parsedAmount = parseFinanceAmount(
      submitted.limitAmount,
      activeCurrency,
      locale
    );
    const startIso = normalizeIsoDate(submitted.startDate);
    const endIso =
      submitted.period === 'custom'
        ? normalizeIsoDate(submitted.endDate)
        : null;
    const endInvalid =
      submitted.period === 'custom' &&
      (!startIso || !isEndDateValid(startIso, endIso));
    const thresholdTrimmed = submitted.alertThreshold.trim();
    const parsedThreshold =
      thresholdTrimmed.length === 0
        ? null
        : parseFinanceRate(thresholdTrimmed, locale, { max: 100 });
    const thresholdInvalid =
      thresholdTrimmed.length > 0 && parsedThreshold === null;

    setErrors((prev) => ({
      ...prev,
      name: trimmedName.length === 0 ? m.financeBudgetNameRequired : null,
      amount: parsedAmount === null ? m.financeBudgetAmountRequired : null,
      endDate: endInvalid ? m.financeBudgetEndAfterStart : null,
      threshold: thresholdInvalid ? m.financePromotionValueInvalid : null,
      form: null,
    }));
    if (
      trimmedName.length === 0 ||
      parsedAmount === null ||
      !startIso ||
      endInvalid ||
      thresholdInvalid
    ) {
      return;
    }

    const epoch = scopeEpochRef.current;
    saveLock.run(async () => {
      await onSaveBudget({
        id: editingBudget?.id,
        name: trimmedName,
        description: submitted.description.trim() || null,
        limitAmount: parsedAmount,
        currency: activeCurrency,
        period: submitted.period,
        walletId: submitted.walletId === ALL_VALUE ? null : submitted.walletId,
        categoryId:
          submitted.categoryId === ALL_VALUE ? null : submitted.categoryId,
        startDate: startIso,
        endDate: submitted.period === 'custom' ? endIso : null,
        alertThreshold:
          parsedThreshold === null
            ? null
            : Math.round(Number(parsedThreshold.canonical)),
      });
      if (
        scopeEpochRef.current === epoch &&
        latestValuesRef.current === submitted
      ) {
        draft.reset(submitted);
        setSheetOpen(false);
      }
    });
  };

  const handleDelete = () => {
    if (!canManage || isNoPermission || !onDeleteBudget || !deletingBudget)
      return;
    const id = deletingBudget.id;
    const epoch = scopeEpochRef.current;
    setErrors((prev) => ({ ...prev, action: null }));
    deleteLock.run(async () => {
      await onDeleteBudget(id);
      if (scopeEpochRef.current === epoch) setDeletingBudget(null);
    });
  };

  const canCreate = !isNoPermission && canManage && Boolean(onSaveBudget);

  return (
    <Screen
      title={m.financeBudgets}
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        isNoPermission ? undefined : (
          <FinanceHeaderActions
            locale={locale}
            showAmounts={showAmounts}
            canCreate={canCreate}
            createLabel={m.financeNewBudget}
            createTestID="finance-budgets-create"
            toggleTestID="finance-budgets-toggle-amounts"
            onToggleAmounts={onToggleAmounts}
            onCreate={openCreate}
          />
        )
      }
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={budgets.length > 0}
        errorBanner={errorBanner}
        emptyIcon="pie-chart-outline"
        onRetry={onRetry}
        onEmptyAction={canCreate ? openCreate : undefined}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.financeNoBudgets,
          emptyDescription: m.financeNoBudgetsBody,
          emptyActionLabel: canCreate ? m.financeNewBudget : undefined,
          errorTitle: m.commonSomethingWentWrong,
          errorDescription: errorDescription ?? m.homeSectionLoadFailed,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.financeNoAccessTitle,
          noPermissionDescription: m.financeNoAccessBody,
        }}
      >
        <ScrollView
          refreshControl={refreshControl}
          contentContainerStyle={{
            paddingHorizontal: theme.mobile.gutter,
            paddingVertical: theme.space['4'],
            gap: theme.space['3'],
          }}
        >
          {errors.action ? (
            <Banner
              testID="finance-budgets-action-error"
              title={errors.action}
              tone="error"
            />
          ) : null}
          {monthlySummaries.map((summary) => (
            <FinanceMonthlyBudgetSummaryCard
              key={summary.currency}
              summary={summary}
              locale={locale}
              showAmounts={showAmounts}
            />
          ))}
          {budgets.length === 0 ? (
            <EmptyState
              icon="pie-chart-outline"
              title={m.financeNoBudgets}
              description={m.financeNoBudgetsBody}
              actionLabel={canCreate ? m.financeNewBudget : undefined}
              onAction={canCreate ? openCreate : undefined}
            />
          ) : (
            budgets.map((budget) => (
              <FinanceBudgetCard
                key={budget.id}
                budget={budget}
                locale={locale}
                showAmounts={showAmounts}
                canManage={canManage && !isNoPermission}
                deleteLocked={deleteLock.isLocked}
                onEdit={onSaveBudget ? openEdit : undefined}
                onDelete={onDeleteBudget ? setDeletingBudget : undefined}
              />
            ))
          )}
        </ScrollView>
      </ScreenStateGate>

      <FinanceBudgetSheet
        visible={sheetOpen}
        isEditing={editingBudget !== null}
        locale={locale}
        currency={activeCurrency}
        showAmounts={showAmounts}
        values={draft.values}
        periodOptions={periodOptions}
        walletOptions={walletOptions}
        categoryOptions={categoryOptions}
        nameError={errors.name}
        amountError={errors.amount}
        endDateError={errors.endDate}
        thresholdError={errors.threshold}
        formError={errors.form}
        saving={saveLock.isLocked}
        onClose={handleCloseSheet}
        onUpdateField={draft.updateField}
        onClearNameError={() => setErrors((p) => ({ ...p, name: null }))}
        onClearAmountError={() => setErrors((p) => ({ ...p, amount: null }))}
        onClearEndDateError={() => setErrors((p) => ({ ...p, endDate: null }))}
        onClearThresholdError={() =>
          setErrors((p) => ({ ...p, threshold: null }))
        }
        onPickStartDate={onPickStartDate}
        onPickEndDate={onPickEndDate}
        onSave={handleSave}
      />

      <FinanceConfirmDialogs
        locale={locale}
        deleteVisible={deletingBudget !== null}
        deleteTitle={m.financeDeleteBudget}
        deleteDescription={m.financeDeleteBudgetBody}
        deleteLoading={deleteLock.isLocked}
        deleteTestID="finance-budget-delete-dialog"
        discardVisible={confirmDiscardOpen}
        discardTestID="finance-budget-discard-dialog"
        onConfirmDelete={handleDelete}
        onCancelDelete={() => setDeletingBudget(null)}
        onConfirmDiscard={() => {
          draft.reset(sourceDraft);
          setConfirmDiscardOpen(false);
          setSheetOpen(false);
        }}
        onCancelDiscard={() => setConfirmDiscardOpen(false)}
      />
    </Screen>
  );
}
