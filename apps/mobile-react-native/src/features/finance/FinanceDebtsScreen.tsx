import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { toAmountInputText } from '../../logic/finance/amountExpression';
import {
  Banner,
  Card,
  EmptyState,
  Screen,
  ScreenStateGate,
  Select,
  Tabs,
  Text,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
  type SelectOption,
} from '../../ui';
import { FinanceDebtCard } from './FinanceDebtCard';
import { FinanceDebtSheet, type DebtFormDraft } from './FinanceDebtSheet';
import { FinanceConfirmDialogs, FinanceHeaderActions } from './FinanceDialogs';
import {
  defaultTodayIso,
  localeSeparators,
  MASKED_AMOUNT,
  normalizeIsoDate,
  parseFinanceAmount,
  parseFinanceRate,
  resolveErrorMessage,
  useScopedDraft,
} from './financeHelpers';
import type {
  FinanceDebtFilterStatus,
  FinanceDebtFilterType,
  FinanceDebtItem,
  FinanceDebtSavePayload,
  FinanceDebtsSummary,
  FinanceDebtStatus,
  FinanceDebtType,
  FinanceInterestType,
  FinanceSelectOption,
} from './types';

export interface FinanceDebtsScreenProps {
  scopeKey?: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  currency?: string;
  todayIso?: string;
  summary: FinanceDebtsSummary | null;
  debts: readonly FinanceDebtItem[];
  wallets?: readonly FinanceSelectOption[];
  typeFilter: FinanceDebtFilterType;
  statusFilter: FinanceDebtFilterStatus;
  showAmounts?: boolean;
  canManage?: boolean;
  describeError?: (error: unknown) => string | null | undefined;
  onToggleAmounts?: () => void;
  onTypeFilterChange: (type: FinanceDebtFilterType) => void;
  onStatusFilterChange: (status: FinanceDebtFilterStatus) => void;
  /** A replayed create returns the normalized fields already stored by Finance. */
  onSaveDebt?: (
    payload: FinanceDebtSavePayload
  ) => void | Promise<void | { replayed: FinanceDebtSavePayload }>;
  onMarkPaid?: (debtId: string) => void | Promise<void>;
  onDeleteDebt?: (debtId: string) => void | Promise<void>;
  onPickStartDate?: (current: string | null) => Promise<string | null> | void;
  onPickDueDate?: (current: string | null) => Promise<string | null> | void;
  onBack?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
}

const NO_WALLET_VALUE = '__none__';

export function FinanceDebtsScreen({
  scopeKey = 'default',
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  currency = 'USD',
  todayIso,
  summary,
  debts,
  wallets = [],
  typeFilter,
  statusFilter,
  showAmounts = false,
  canManage = true,
  describeError,
  onToggleAmounts,
  onTypeFilterChange,
  onStatusFilterChange,
  onSaveDebt,
  onMarkPaid,
  onDeleteDebt,
  onPickStartDate,
  onPickDueDate,
  onBack,
  onRetry,
  errorDescription,
}: FinanceDebtsScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingSnapshot, setEditingSnapshot] =
    useState<FinanceDebtItem | null>(null);
  const [deletingDebt, setDeletingDebt] = useState<FinanceDebtItem | null>(
    null
  );
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const [errors, setErrors] = useState({
    name: null as string | null,
    amount: null as string | null,
    due: null as string | null,
    rate: null as string | null,
    form: null as string | null,
    action: null as string | null,
  });

  const saveTarget = useRef<{ client_debt_id: string } | { id: string } | null>(
    null
  );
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
    setDeletingDebt(null);
    setConfirmDiscardOpen(false);
    setErrors({
      name: null,
      amount: null,
      due: null,
      rate: null,
      form: null,
      action: null,
    });
  }, [scopeKey]);

  const editingDebt = useMemo(
    () =>
      editingId
        ? (debts.find((item) => item.id === editingId) ?? editingSnapshot)
        : null,
    [debts, editingId, editingSnapshot]
  );
  const { decimal } = localeSeparators(locale);

  const sourceDraft = useMemo<DebtFormDraft>(
    () =>
      editingDebt
        ? {
            name: editingDebt.name,
            type: editingDebt.type,
            status: editingDebt.status,
            currency: editingDebt.currency ?? currency,
            counterparty: editingDebt.counterparty ?? '',
            principalAmount: toAmountInputText(
              editingDebt.principalRaw,
              decimal
            ),
            interestRate: editingDebt.interestRate
              ? editingDebt.interestRate.replace('.', decimal)
              : '',
            interestType: editingDebt.interestType ?? 'simple',
            startDate:
              normalizeIsoDate(editingDebt.startDate) ?? fallbackTodayIso,
            dueDate: normalizeIsoDate(editingDebt.dueDate),
            walletId: editingDebt.walletId ?? NO_WALLET_VALUE,
            description: editingDebt.description ?? '',
          }
        : {
            name: '',
            type: 'debt',
            status: 'active',
            currency,
            counterparty: '',
            principalAmount: '',
            interestRate: '',
            interestType: 'simple',
            startDate: fallbackTodayIso,
            dueDate: null,
            walletId: NO_WALLET_VALUE,
            description: '',
          },
    [editingDebt, currency, fallbackTodayIso, decimal]
  );

  const draft = useScopedDraft({
    source: sourceDraft,
    ready: sheetOpen,
    identity: `${scopeKey}:${sheetOpen ? (editingId ?? 'new-debt') : 'closed'}`,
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
  const mutationLock = useSubmitLock({
    onError: (err) => {
      setDeletingDebt(null);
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
    if ((!canManage || isNoPermission) && deletingDebt) setDeletingDebt(null);
  }, [canManage, isNoPermission, sheetOpen, deletingDebt]);

  const statusOptions = useMemo<readonly SelectOption<FinanceDebtStatus>[]>(
    () => [
      { value: 'active', label: m.financeDebtStatusActive },
      { value: 'paid', label: m.financeDebtStatusPaid },
      { value: 'defaulted', label: m.financeDebtStatusDefaulted },
      { value: 'cancelled', label: m.financeDebtStatusCancelled },
    ],
    [m]
  );
  const statusFilterOptions = useMemo<
    readonly SelectOption<FinanceDebtFilterStatus>[]
  >(
    () => [{ value: 'all', label: m.financeDebtStatusAll }, ...statusOptions],
    [m.financeDebtStatusAll, statusOptions]
  );
  const debtTypeOptions = useMemo<readonly SelectOption<FinanceDebtType>[]>(
    () => [
      { value: 'debt', label: m.financeDebtTypeDebt },
      { value: 'loan', label: m.financeDebtTypeLoan },
    ],
    [m]
  );
  const interestTypeOptions = useMemo<
    readonly SelectOption<FinanceInterestType>[]
  >(
    () => [
      { value: 'simple', label: m.financeDebtInterestSimple },
      { value: 'compound', label: m.financeDebtInterestCompound },
    ],
    [m]
  );
  const walletOptions = useMemo<readonly SelectOption<string>[]>(
    () => [
      { value: NO_WALLET_VALUE, label: m.financeDebtNoWallet },
      ...wallets.map((w) => ({ value: w.id, label: w.label })),
    ],
    [wallets, m.financeDebtNoWallet]
  );

  const openCreate = () => {
    if (!canManage || isNoPermission) return;
    saveTarget.current = { client_debt_id: globalThis.expo.uuidv4() };
    setEditingId(null);
    setEditingSnapshot(null);
    setErrors((p) => ({
      ...p,
      name: null,
      amount: null,
      due: null,
      rate: null,
      form: null,
    }));
    setSheetOpen(true);
  };

  const openEdit = (item: FinanceDebtItem) => {
    if (!canManage || isNoPermission) return;
    saveTarget.current = { id: item.id };
    setEditingId(item.id);
    setEditingSnapshot(item);
    setErrors((p) => ({
      ...p,
      name: null,
      amount: null,
      due: null,
      rate: null,
      form: null,
    }));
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
    if (!canManage || isNoPermission || !onSaveDebt) return;
    const target = saveTarget.current;
    if (!target) return;
    const submitted = latestRef.current;
    const trimmedName = submitted.name.trim();
    const parsedPrincipal = parseFinanceAmount(
      submitted.principalAmount,
      submitted.currency,
      locale
    );
    const rateTrimmed = submitted.interestRate.trim();
    const parsedRate =
      rateTrimmed.length === 0
        ? null
        : parseFinanceRate(rateTrimmed, locale, { max: 100 });
    const rateInvalid = rateTrimmed.length > 0 && parsedRate === null;
    const startIso = normalizeIsoDate(submitted.startDate) ?? fallbackTodayIso;
    const dueIso = normalizeIsoDate(submitted.dueDate);
    const dueInvalid = dueIso !== null && dueIso < startIso;
    const fractional = parsedPrincipal?.includes('.');

    setErrors((p) => ({
      ...p,
      name: trimmedName.length === 0 ? m.financeDebtNameRequired : null,
      amount:
        parsedPrincipal === null
          ? m.financeDebtAmountRequired
          : fractional
            ? m.financeDebtWholeAmount
            : null,
      rate: rateInvalid ? m.financeDebtRateRange : null,
      due: dueInvalid ? m.financeDebtDueOrder : null,
      form: null,
    }));
    if (
      trimmedName.length === 0 ||
      parsedPrincipal === null ||
      fractional ||
      dueInvalid ||
      rateInvalid
    )
      return;

    const epoch = scopeEpochRef.current;
    saveLock.run(async () => {
      const fields = {
        name: trimmedName,
        type: submitted.type,
        status: submitted.status,
        currency: submitted.currency,
        counterparty: submitted.counterparty.trim() || null,
        principalAmount: parsedPrincipal,
        interestRate:
          parsedRate && !parsedRate.isZero ? parsedRate.canonical : null,
        interestType:
          parsedRate === null || parsedRate.isZero
            ? null
            : submitted.interestType,
        startDate: startIso,
        dueDate: dueIso,
        walletId:
          submitted.walletId === NO_WALLET_VALUE ? null : submitted.walletId,
        description: submitted.description.trim() || null,
      };
      const result = await onSaveDebt({ ...target, ...fields });
      if (scopeEpochRef.current !== epoch || saveTarget.current !== target)
        return;
      if ('client_debt_id' in target) {
        // An acknowledged create must never be retried, even if the correction fails.
        const update = { id: target.client_debt_id };
        saveTarget.current = update;
        if (
          result &&
          (Object.keys(fields) as (keyof typeof fields)[]).some(
            (key) => result.replayed[key] !== fields[key]
          )
        ) {
          await onSaveDebt({ ...update, ...fields });
        }
      }
      if (scopeEpochRef.current === epoch && latestRef.current === submitted) {
        draft.reset(submitted);
        setSheetOpen(false);
      }
    });
  };

  const handleMarkPaid = (debtId: string) => {
    if (!canManage || isNoPermission || !onMarkPaid) return;
    setErrors((p) => ({ ...p, action: null }));
    mutationLock.run(() => onMarkPaid(debtId));
  };

  const handleDelete = () => {
    if (!canManage || isNoPermission || !onDeleteDebt || !deletingDebt) return;
    const id = deletingDebt.id;
    const epoch = scopeEpochRef.current;
    setErrors((p) => ({ ...p, action: null }));
    mutationLock.run(async () => {
      await onDeleteDebt(id);
      if (scopeEpochRef.current === epoch) setDeletingDebt(null);
    });
  };

  const canCreate = !isNoPermission && canManage && Boolean(onSaveDebt);
  const mask = (val: string) => (showAmounts ? val : MASKED_AMOUNT);
  const isFiltered = typeFilter !== 'all' || statusFilter !== 'all';

  return (
    <Screen
      title={m.financeDebts}
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        isNoPermission ? undefined : (
          <FinanceHeaderActions
            locale={locale}
            showAmounts={showAmounts}
            canCreate={canCreate}
            createLabel={m.financeDebtNew}
            createTestID="finance-debts-create"
            toggleTestID="finance-debts-toggle-amounts"
            onToggleAmounts={onToggleAmounts}
            onCreate={openCreate}
          />
        )
      }
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={debts.length > 0 || summary !== null}
        errorBanner={errorBanner}
        emptyIcon="cash-outline"
        onRetry={onRetry}
        onEmptyAction={canCreate ? openCreate : undefined}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.financeDebtsEmpty,
          emptyDescription: m.financeDebtsEmptyBody,
          emptyActionLabel: canCreate ? m.financeDebtNew : undefined,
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
              testID="finance-debts-action-error"
              title={errors.action}
              tone="error"
            />
          ) : null}
          {summary ? (
            <Card testID="finance-debts-summary">
              <View style={[styles.summaryGrid, { gap: theme.space['2'] }]}>
                <View style={styles.flex}>
                  <Text variant="small" tone="muted">
                    {m.financeDebtsYouOwe}
                  </Text>
                  <Text variant="ui" tone="destructive">
                    {mask(summary.youOweLabel)}
                  </Text>
                </View>
                <View style={styles.flex}>
                  <Text variant="small" tone="muted">
                    {m.financeDebtsOwedToYou}
                  </Text>
                  <Text variant="ui" tone="green">
                    {mask(summary.owedToYouLabel)}
                  </Text>
                </View>
                <View style={styles.flex}>
                  <Text variant="small" tone="muted">
                    {m.financeDebtsNetPosition}
                  </Text>
                  <Text variant="ui">{mask(summary.netPositionLabel)}</Text>
                </View>
              </View>
            </Card>
          ) : null}
          <Tabs<FinanceDebtFilterType>
            testID="finance-debts-type-tabs"
            value={typeFilter}
            onChange={onTypeFilterChange}
            items={[
              { key: 'all', label: m.financeAll },
              { key: 'debt', label: m.financeDebtTypesDebt },
              { key: 'loan', label: m.financeDebtTypesLoan },
            ]}
          />
          <Select<FinanceDebtFilterStatus>
            testID="finance-debts-status-select"
            label={m.financeDebtStatus}
            placeholder={m.financeDebtStatusAll}
            closeLabel={m.commonClose}
            value={statusFilter}
            options={statusFilterOptions}
            onChange={onStatusFilterChange}
          />
          {debts.length === 0 ? (
            <EmptyState
              icon="cash-outline"
              title={isFiltered ? m.financeDebtsNoMatches : m.financeDebtsEmpty}
              description={isFiltered ? undefined : m.financeDebtsEmptyBody}
              actionLabel={
                !isFiltered && canCreate ? m.financeDebtNew : undefined
              }
              onAction={!isFiltered && canCreate ? openCreate : undefined}
            />
          ) : (
            debts.map((debt) => (
              <FinanceDebtCard
                key={debt.id}
                debt={debt}
                locale={locale}
                showAmounts={showAmounts}
                canManage={canManage && !isNoPermission}
                mutationLocked={mutationLock.isLocked}
                onMarkPaid={onMarkPaid ? handleMarkPaid : undefined}
                onEdit={onSaveDebt ? openEdit : undefined}
                onDelete={onDeleteDebt ? setDeletingDebt : undefined}
              />
            ))
          )}
        </ScrollView>
      </ScreenStateGate>

      <FinanceDebtSheet
        visible={sheetOpen}
        isEditing={editingDebt !== null}
        locale={locale}
        showAmounts={showAmounts}
        values={draft.values}
        debtTypeOptions={debtTypeOptions}
        statusOptions={statusOptions}
        interestTypeOptions={interestTypeOptions}
        walletOptions={walletOptions}
        nameError={errors.name}
        amountError={errors.amount}
        dueError={errors.due}
        rateError={errors.rate}
        formError={errors.form}
        saving={saveLock.isLocked}
        onClose={handleCloseSheet}
        onUpdateField={(key, value) => {
          if (key === 'dueDate' || key === 'startDate')
            setErrors((p) => ({ ...p, due: null }));
          draft.updateField(key, value);
        }}
        onClearNameError={() => setErrors((p) => ({ ...p, name: null }))}
        onClearAmountError={() => setErrors((p) => ({ ...p, amount: null }))}
        onClearRateError={() => setErrors((p) => ({ ...p, rate: null }))}
        onPickStartDate={onPickStartDate}
        onPickDueDate={onPickDueDate}
        onSave={handleSave}
      />

      <FinanceConfirmDialogs
        locale={locale}
        deleteVisible={deletingDebt !== null}
        deleteTitle={formatMessage(
          m.financeDebtDeleteTitle,
          { name: deletingDebt?.name ?? '' },
          locale
        )}
        deleteDescription={m.financeDebtDeleteBody}
        deleteLoading={mutationLock.isLocked}
        deleteTestID="finance-debt-delete-dialog"
        discardVisible={confirmDiscardOpen}
        discardTestID="finance-debt-discard-dialog"
        onConfirmDelete={handleDelete}
        onCancelDelete={() => setDeletingDebt(null)}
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

const styles = StyleSheet.create({
  flex: { flex: 1 },
  summaryGrid: { flexDirection: 'row', alignItems: 'flex-start' },
});
