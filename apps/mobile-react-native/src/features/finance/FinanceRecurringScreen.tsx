import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { toAmountInputText } from '../../logic/finance/amountExpression';
import {
  Banner,
  EmptyState,
  Screen,
  ScreenStateGate,
  Tabs,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
  type SelectOption,
} from '../../ui';
import { FinanceConfirmDialogs, FinanceHeaderActions } from './FinanceDialogs';
import {
  defaultTodayIso,
  isEndDateValid,
  localeSeparators,
  normalizeIsoDate,
  parseFinanceAmount,
  resolveErrorMessage,
  useScopedDraft,
} from './financeHelpers';
import {
  FinanceRecurringCard,
  FinanceRecurringSummaryCard,
} from './FinanceRecurringCard';
import {
  FinanceRecurringSheet,
  type RecurringDraft,
} from './FinanceRecurringSheet';
import type {
  FinanceRecurringFrequency,
  FinanceRecurringItem,
  FinanceRecurringSavePayload,
  FinanceRecurringSummary,
  FinanceRecurringTab,
  FinanceSelectOption,
} from './types';

export interface FinanceRecurringScreenProps {
  scopeKey?: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  currency?: string;
  todayIso?: string;
  activeTab: FinanceRecurringTab;
  summary: FinanceRecurringSummary | null;
  rules: readonly FinanceRecurringItem[];
  wallets?: readonly FinanceSelectOption[];
  categories?: readonly FinanceSelectOption[];
  showAmounts?: boolean;
  canManage?: boolean;
  describeError?: (error: unknown) => string | null | undefined;
  onTabChange: (tab: FinanceRecurringTab) => void;
  onToggleAmounts?: () => void;
  onSaveRule?: (payload: FinanceRecurringSavePayload) => void | Promise<void>;
  onDeleteRule?: (ruleId: string) => void | Promise<void>;
  onPickStartDate?: (current: string | null) => Promise<string | null> | void;
  onPickEndDate?: (current: string | null) => Promise<string | null> | void;
  onBack?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
}

const NONE_VALUE = '__none__';

export function FinanceRecurringScreen({
  scopeKey = 'default',
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  currency = 'USD',
  todayIso,
  activeTab,
  summary,
  rules,
  wallets = [],
  categories = [],
  showAmounts = false,
  canManage = true,
  describeError,
  onTabChange,
  onToggleAmounts,
  onSaveRule,
  onDeleteRule,
  onPickStartDate,
  onPickEndDate,
  onBack,
  onRetry,
  errorDescription,
}: FinanceRecurringScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingSnapshot, setEditingSnapshot] =
    useState<FinanceRecurringItem | null>(null);
  const [deletingRule, setDeletingRule] = useState<FinanceRecurringItem | null>(
    null
  );
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const [errors, setErrors] = useState({
    name: null as string | null,
    amount: null as string | null,
    wallet: null as string | null,
    endDate: null as string | null,
    form: null as string | null,
    action: null as string | null,
  });

  const scopeEpochRef = useRef(0);
  const fallbackTodayIso = useMemo(
    () => normalizeIsoDate(todayIso) ?? defaultTodayIso(),
    [todayIso]
  );

  useEffect(() => {
    scopeEpochRef.current += 1;
    setSheetOpen(false);
    setEditingId(null);
    setEditingSnapshot(null);
    setDeletingRule(null);
    setConfirmDiscardOpen(false);
    setErrors({
      name: null,
      amount: null,
      wallet: null,
      endDate: null,
      form: null,
      action: null,
    });
  }, [scopeKey]);

  const editingRule = useMemo(
    () =>
      editingId
        ? (rules.find((item) => item.id === editingId) ?? editingSnapshot)
        : null,
    [rules, editingId, editingSnapshot]
  );
  const defaultWalletId = wallets[0]?.id ?? NONE_VALUE;
  const { decimal } = localeSeparators(locale);

  const sourceDraft = useMemo<RecurringDraft>(
    () =>
      editingRule
        ? {
            name: editingRule.name,
            description: editingRule.description ?? '',
            signedAmount: toAmountInputText(editingRule.amountRaw, decimal),
            frequency: editingRule.frequency,
            walletId: editingRule.walletId ?? defaultWalletId,
            categoryId: editingRule.categoryId ?? NONE_VALUE,
            startDate:
              normalizeIsoDate(editingRule.startDate) ?? fallbackTodayIso,
            endDate: normalizeIsoDate(editingRule.endDate),
          }
        : {
            name: '',
            description: '',
            signedAmount: '',
            frequency: 'monthly',
            walletId: defaultWalletId,
            categoryId: NONE_VALUE,
            startDate: fallbackTodayIso,
            endDate: null,
          },
    [editingRule, defaultWalletId, fallbackTodayIso, decimal]
  );

  const draft = useScopedDraft({
    source: sourceDraft,
    ready: sheetOpen,
    identity: `${scopeKey}:${sheetOpen ? (editingId ?? 'new-recurring') : 'closed'}`,
  });
  const latestRef = useRef(draft.values);
  latestRef.current = draft.values;

  const saveLock = useSubmitLock({
    onError: (err) =>
      setErrors((p) => ({
        ...p,
        form: resolveErrorMessage(
          err,
          describeError,
          m.commonSomethingWentWrong
        ),
      })),
  });
  const deleteLock = useSubmitLock({
    onError: (err) => {
      setDeletingRule(null);
      setErrors((p) => ({
        ...p,
        action: resolveErrorMessage(
          err,
          describeError,
          m.commonSomethingWentWrong
        ),
      }));
    },
  });

  const isNoPermission = status === 'no-permission';

  useEffect(() => {
    if ((!canManage || isNoPermission) && sheetOpen) setSheetOpen(false);
    if ((!canManage || isNoPermission) && deletingRule) setDeletingRule(null);
  }, [canManage, isNoPermission, sheetOpen, deletingRule]);

  const frequencyLabels: Record<FinanceRecurringFrequency, string> = {
    daily: m.financeRecurringDaily,
    weekly: m.financeRecurringWeekly,
    monthly: m.financeRecurringMonthly,
    yearly: m.financeRecurringYearly,
  };
  const frequencyOptions = useMemo<
    readonly SelectOption<FinanceRecurringFrequency>[]
  >(
    () => [
      { value: 'daily', label: m.financeRecurringDaily },
      { value: 'weekly', label: m.financeRecurringWeekly },
      { value: 'monthly', label: m.financeRecurringMonthly },
      { value: 'yearly', label: m.financeRecurringYearly },
    ],
    [m]
  );
  const walletOptions = useMemo<readonly SelectOption<string>[]>(
    () => [
      { value: NONE_VALUE, label: m.financeSelectWallet },
      ...wallets.map((w) => ({ value: w.id, label: w.label })),
    ],
    [wallets, m.financeSelectWallet]
  );
  const categoryOptions = useMemo<readonly SelectOption<string>[]>(
    () => [
      { value: NONE_VALUE, label: m.financeCheckpointsNoCategory },
      ...categories.map((c) => ({ value: c.id, label: c.label })),
    ],
    [categories, m.financeCheckpointsNoCategory]
  );

  const clearFormErrors = () =>
    setErrors((p) => ({
      ...p,
      name: null,
      amount: null,
      wallet: null,
      endDate: null,
      form: null,
    }));

  const openCreate = () => {
    if (!canManage || isNoPermission) return;
    setEditingId(null);
    setEditingSnapshot(null);
    clearFormErrors();
    setSheetOpen(true);
  };

  const openEdit = (rule: FinanceRecurringItem) => {
    if (!canManage || isNoPermission) return;
    setEditingId(rule.id);
    setEditingSnapshot(rule);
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
    if (!canManage || isNoPermission || !onSaveRule) return;
    const submitted = latestRef.current;
    const trimmedName = submitted.name.trim();
    const selectedWallet = wallets.find((w) => w.id === submitted.walletId);
    const activeCurrency =
      selectedWallet?.currency ?? editingRule?.currency ?? currency;
    const parsedAmount = parseFinanceAmount(
      submitted.signedAmount,
      activeCurrency,
      locale,
      { allowNegative: true }
    );
    const walletMissing = submitted.walletId === NONE_VALUE;
    const startIso = normalizeIsoDate(submitted.startDate) ?? fallbackTodayIso;
    const endIso = normalizeIsoDate(submitted.endDate);
    const endInvalid =
      submitted.endDate !== null && !isEndDateValid(startIso, endIso);

    setErrors((p) => ({
      ...p,
      name: trimmedName.length === 0 ? m.commonRequired : null,
      amount: parsedAmount === null ? m.financeInvalidAmount : null,
      wallet: walletMissing ? m.financeSelectWallet : null,
      endDate: endInvalid ? m.financeBudgetEndAfterStart : null,
      form: null,
    }));
    if (
      trimmedName.length === 0 ||
      parsedAmount === null ||
      walletMissing ||
      endInvalid
    )
      return;

    const epoch = scopeEpochRef.current;
    saveLock.run(async () => {
      await onSaveRule({
        id: editingRule?.id,
        name: trimmedName,
        description: submitted.description.trim() || null,
        signedAmount: parsedAmount,
        frequency: submitted.frequency,
        walletId: submitted.walletId,
        categoryId:
          submitted.categoryId === NONE_VALUE ? null : submitted.categoryId,
        startDate: startIso,
        endDate: endIso,
      });
      if (scopeEpochRef.current === epoch && latestRef.current === submitted) {
        draft.reset(submitted);
        setSheetOpen(false);
      }
    });
  };

  const handleDelete = () => {
    if (!canManage || isNoPermission || !onDeleteRule || !deletingRule) return;
    const id = deletingRule.id;
    const epoch = scopeEpochRef.current;
    setErrors((p) => ({ ...p, action: null }));
    deleteLock.run(async () => {
      await onDeleteRule(id);
      if (scopeEpochRef.current === epoch) setDeletingRule(null);
    });
  };

  const canCreate = !isNoPermission && canManage && Boolean(onSaveRule);

  return (
    <Screen
      title={m.financeRecurring}
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        isNoPermission ? undefined : (
          <FinanceHeaderActions
            locale={locale}
            showAmounts={showAmounts}
            canCreate={canCreate}
            createLabel={m.financeRecurringNew}
            createTestID="finance-recurring-create"
            toggleTestID="finance-recurring-toggle-amounts"
            onToggleAmounts={onToggleAmounts}
            onCreate={openCreate}
          />
        )
      }
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={rules.length > 0 || summary !== null}
        errorBanner={errorBanner}
        emptyIcon="repeat-outline"
        onRetry={onRetry}
        onEmptyAction={canCreate ? openCreate : undefined}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.financeRecurringEmpty,
          emptyActionLabel: canCreate ? m.financeRecurringNew : undefined,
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
          contentContainerStyle={{
            paddingHorizontal: theme.mobile.gutter,
            paddingVertical: theme.space['3'],
            gap: theme.space['3'],
          }}
        >
          {errors.action ? (
            <Banner
              testID="finance-recurring-action-error"
              title={errors.action}
              tone="error"
            />
          ) : null}
          <Tabs<FinanceRecurringTab>
            testID="finance-recurring-tabs"
            value={activeTab}
            onChange={onTabChange}
            items={[
              { key: 'upcoming', label: m.financeRecurringUpcoming },
              { key: 'all', label: m.financeRecurringAllRules },
            ]}
          />
          {summary ? (
            <FinanceRecurringSummaryCard
              summary={summary}
              locale={locale}
              showAmounts={showAmounts}
            />
          ) : null}
          {rules.length === 0 ? (
            <EmptyState
              icon="repeat-outline"
              title={
                activeTab === 'upcoming'
                  ? m.financeRecurringNoneUpcoming
                  : m.financeRecurringEmpty
              }
              actionLabel={canCreate ? m.financeRecurringNew : undefined}
              onAction={canCreate ? openCreate : undefined}
            />
          ) : (
            rules.map((rule) => (
              <FinanceRecurringCard
                key={rule.id}
                rule={rule}
                locale={locale}
                showAmounts={showAmounts}
                canManage={canManage && !isNoPermission}
                deleteLocked={deleteLock.isLocked}
                frequencyLabels={frequencyLabels}
                onEdit={onSaveRule ? openEdit : undefined}
                onDelete={onDeleteRule ? setDeletingRule : undefined}
              />
            ))
          )}
        </ScrollView>
      </ScreenStateGate>

      <FinanceRecurringSheet
        visible={sheetOpen}
        isEditing={editingRule !== null}
        locale={locale}
        showAmounts={showAmounts}
        values={draft.values}
        frequencyOptions={frequencyOptions}
        walletOptions={walletOptions}
        categoryOptions={categoryOptions}
        nameError={errors.name}
        amountError={errors.amount}
        walletError={errors.wallet}
        endDateError={errors.endDate}
        formError={errors.form}
        saving={saveLock.isLocked}
        onClose={handleCloseSheet}
        onUpdateField={draft.updateField}
        onClearNameError={() => setErrors((p) => ({ ...p, name: null }))}
        onClearAmountError={() => setErrors((p) => ({ ...p, amount: null }))}
        onClearWalletError={() => setErrors((p) => ({ ...p, wallet: null }))}
        onClearEndDateError={() => setErrors((p) => ({ ...p, endDate: null }))}
        onPickStartDate={onPickStartDate}
        onPickEndDate={onPickEndDate}
        onSave={handleSave}
      />

      <FinanceConfirmDialogs
        locale={locale}
        deleteVisible={deletingRule !== null}
        deleteTitle={m.financeRecurringDelete}
        deleteDescription={deletingRule?.name}
        deleteLoading={deleteLock.isLocked}
        deleteTestID="finance-recurring-delete-dialog"
        discardVisible={confirmDiscardOpen}
        discardTestID="finance-recurring-discard-dialog"
        onConfirmDelete={handleDelete}
        onCancelDelete={() => setDeletingRule(null)}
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
