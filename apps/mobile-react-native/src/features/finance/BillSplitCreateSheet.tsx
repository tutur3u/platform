import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  Dialog,
  Select,
  Sheet,
  Text,
  TextField,
  useSubmitLock,
  useTheme,
  type SelectOption,
} from '../../ui';
import { FinanceAmountField } from './FinanceAmountField';
import { resolveErrorMessage } from './financeHelpers';
import {
  BillSplitCreatePeopleSection,
  BillSplitCreatePreviewSection,
  BillSplitCreateSharesSection,
  formatBillSplitMismatchMessage,
  type SelectedSplitPerson,
} from './BillSplitCreateSections';
import { BillSplitPeoplePickerSheet } from './BillSplitPeoplePickerSheet';
import {
  BILL_SPLIT_AMOUNT_MAX_LENGTH,
  BILL_SPLIT_MAX_PEOPLE,
  BILL_SPLIT_TITLE_MAX_LENGTH,
  computeBillSplitLedger,
  computeEqualShares,
  computeExactShares,
  computePercentageShares,
  currencyMinorDigitsForSplit,
  newBillSplitUuid,
  normalizeCurrencyCode,
  parseBillSplitPositiveMinor,
} from './splitLogic';
import type {
  BillSplitAllocationKind,
  BillSplitAllocationPayload,
  BillSplitComputedShare,
  BillSplitCreatePayload,
  BillSplitDirectoryPerson,
  BillSplitLedger,
} from './splitTypes';

export interface BillSplitCreateSheetProps {
  /** Required feature flag; when false nothing renders. */
  enabled: boolean;
  /** Required account + workspace scope key; resets form state when changed. */
  scopeKey: string;
  visible: boolean;
  locale?: Locale;
  /** Workspace currency code for this bill split (never mixed). */
  currency: string;
  minorDigits?: number;
  showAmounts?: boolean;
  onSearchPeople?: (
    query: string
  ) => Promise<readonly BillSplitDirectoryPerson[]>;
  onPreviewSplit?: (
    payload: BillSplitCreatePayload
  ) => Promise<BillSplitLedger>;
  onCreateSplit?: (payload: BillSplitCreatePayload) => Promise<string | void>;
  describeError?: (error: unknown) => string | null | undefined;
  onClose: () => void;
}

export function BillSplitCreateSheet(props: BillSplitCreateSheetProps) {
  if (!props.enabled) return null;
  return <BillSplitCreateSheetBody key={props.scopeKey} {...props} />;
}

function BillSplitCreateSheetBody({
  enabled,
  scopeKey,
  visible,
  locale = 'en',
  currency,
  minorDigits,
  showAmounts = false,
  onSearchPeople,
  onPreviewSplit,
  onCreateSplit,
  describeError,
  onClose,
}: BillSplitCreateSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const normalizedCurrency = normalizeCurrencyCode(currency);
  const digits = currencyMinorDigitsForSplit(normalizedCurrency, minorDigits);

  const [splitId, setSplitId] = useState(() => newBillSplitUuid());
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [people, setPeople] = useState<readonly SelectedSplitPerson[]>([]);
  const [excludedIds, setExcludedIds] = useState<ReadonlySet<string>>(
    () => new Set()
  );
  const [payerId, setPayerId] = useState<string | null>(null);
  const [allocation, setAllocation] =
    useState<BillSplitAllocationKind>('equal');
  const [exactInputs, setExactInputs] = useState<
    Readonly<Record<string, string>>
  >({});
  const [percentInputs, setPercentInputs] = useState<
    Readonly<Record<string, string>>
  >({});
  const [preview, setPreview] = useState<BillSplitLedger | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const scopeEpochRef = useRef(0);

  useEffect(() => {
    return () => {
      scopeEpochRef.current += 1;
    };
  }, []);

  useEffect(() => {
    scopeEpochRef.current += 1;
    setSplitId(newBillSplitUuid());
    setTitle('');
    setAmount('');
    setPeople([]);
    setExcludedIds(new Set());
    setPayerId(null);
    setAllocation('equal');
    setExactInputs({});
    setPercentInputs({});
    setPreview(null);
    setPickerOpen(false);
    setDiscardOpen(false);
    setSubmitted(false);
    setFormError(null);
  }, [scopeKey, visible, enabled]);

  const isDirty =
    title.trim().length > 0 ||
    amount.trim().length > 0 ||
    people.length > 0 ||
    Object.values(exactInputs).some((v) => v.trim().length > 0) ||
    Object.values(percentInputs).some((v) => v.trim().length > 0);

  const submitLock = useSubmitLock();

  const handleRequestClose = () => {
    if (submitLock.isLocked) return;
    if (isDirty) {
      setDiscardOpen(true);
      return;
    }
    onClose();
  };

  useEffect(() => {
    if (!enabled || !visible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (pickerOpen) {
        setPickerOpen(false);
        return true;
      }
      if (discardOpen) {
        setDiscardOpen(false);
        return true;
      }
      if (submitLock.isLocked) return true;
      if (isDirty) {
        setDiscardOpen(true);
        return true;
      }
      onClose();
      return true;
    });
    return () => sub.remove();
  }, [
    enabled,
    visible,
    pickerOpen,
    discardOpen,
    isDirty,
    submitLock.isLocked,
    onClose,
  ]);

  const clearPreviewAndErrors = () => {
    setPreview(null);
    setFormError(null);
  };

  const includedPeople = useMemo(
    () => people.filter((p) => !excludedIds.has(p.id)),
    [people, excludedIds]
  );
  const includedIds = useMemo(
    () => includedPeople.map((p) => p.id),
    [includedPeople]
  );

  const parsedTotalMinor = useMemo(
    () =>
      parseBillSplitPositiveMinor(amount, normalizedCurrency, locale, digits),
    [amount, normalizedCurrency, locale, digits]
  );

  const equalShares = useMemo(
    () =>
      allocation === 'equal' && parsedTotalMinor !== null
        ? computeEqualShares(parsedTotalMinor, includedIds)
        : [],
    [allocation, parsedTotalMinor, includedIds]
  );

  const exactValidation = useMemo(
    () =>
      allocation === 'exact' && parsedTotalMinor !== null
        ? computeExactShares(
            parsedTotalMinor,
            includedIds,
            exactInputs,
            normalizedCurrency,
            locale,
            digits
          )
        : null,
    [
      allocation,
      parsedTotalMinor,
      includedIds,
      exactInputs,
      normalizedCurrency,
      locale,
      digits,
    ]
  );

  const percentValidation = useMemo(
    () =>
      allocation === 'percentage' && parsedTotalMinor !== null
        ? computePercentageShares(
            parsedTotalMinor,
            includedIds,
            percentInputs,
            locale
          )
        : null,
    [allocation, parsedTotalMinor, includedIds, percentInputs, locale]
  );

  const activeComputedShares: readonly BillSplitComputedShare[] =
    allocation === 'equal'
      ? equalShares
      : allocation === 'percentage' && percentValidation?.ok
        ? percentValidation.shares
        : [];

  const excludeDirectoryKeys = useMemo(
    () => new Set(people.map((p) => `${p.kind}:${p.directoryId}`)),
    [people]
  );

  const methodOptions = useMemo<
    readonly SelectOption<BillSplitAllocationKind>[]
  >(
    () => [
      { value: 'equal', label: m.financeBillSplitEqual },
      { value: 'exact', label: m.financeBillSplitExact },
      { value: 'percentage', label: m.financeBillSplitPercentage },
    ],
    [m]
  );

  if (!enabled) return null;

  const mismatchMessage = formatBillSplitMismatchMessage({
    locale,
    currency: normalizedCurrency,
    minorDigits: digits,
    allocation,
    parsedTotalMinor,
    includedCount: includedIds.length,
    exactValidation,
    percentValidation,
    showAmounts,
  });
  const hasAnyShareTyped =
    allocation === 'exact'
      ? includedIds.some((id) => (exactInputs[id] ?? '').trim().length > 0)
      : allocation === 'percentage'
        ? includedIds.some((id) => (percentInputs[id] ?? '').trim().length > 0)
        : false;
  const showMismatchBanner =
    mismatchMessage !== null && (submitted || hasAnyShareTyped);

  const handleAddDirectoryPerson = (person: BillSplitDirectoryPerson) => {
    setPickerOpen(false);
    if (people.length >= BILL_SPLIT_MAX_PEOPLE) return;
    if (excludeDirectoryKeys.has(`${person.kind}:${person.id}`)) return;
    const newId = newBillSplitUuid();
    const next: SelectedSplitPerson = {
      id: newId,
      directoryId: person.id,
      name: person.displayName || m.financeBillSplitUnnamed,
      kind: person.kind,
    };
    setPeople((prev) => [...prev, next]);
    setPayerId((prev) => prev ?? newId);
    clearPreviewAndErrors();
  };

  const buildAllocationPayload = (): {
    payload: BillSplitAllocationPayload;
    shares: readonly BillSplitComputedShare[];
  } | null => {
    if (parsedTotalMinor === null || includedIds.length === 0) return null;
    if (allocation === 'equal') {
      return {
        payload: { kind: 'equal', participantIds: includedIds },
        shares: equalShares,
      };
    }
    if (allocation === 'exact') {
      if (!exactValidation || !exactValidation.ok) return null;
      return {
        payload: {
          kind: 'exact',
          shares: exactValidation.shares.map((s) => ({
            participantId: s.participantId,
            amountMinor: Number(s.amountMinor),
          })),
        },
        shares: exactValidation.shares,
      };
    }
    if (!percentValidation || !percentValidation.ok) return null;
    return {
      payload: {
        kind: 'percentage',
        shares: percentValidation.shares.map((s) => ({
          participantId: s.participantId,
          basisPoints: Number(s.basisPoints ?? 0n),
        })),
      },
      shares: percentValidation.shares,
    };
  };

  const handleSubmit = () => {
    setSubmitted(true);
    setFormError(null);
    const trimmedTitle = title.trim();
    if (
      normalizedCurrency.length === 0 ||
      trimmedTitle.length === 0 ||
      parsedTotalMinor === null ||
      payerId === null ||
      includedIds.length === 0
    ) {
      return;
    }

    const built = buildAllocationPayload();
    if (!built) return;

    const currencyValue = { code: normalizedCurrency, minorDigits: digits };
    const payload: BillSplitCreatePayload = {
      id: splitId,
      title: trimmedTitle,
      currency: currencyValue,
      finalized: true,
      participants: people.map((p) => ({
        id: p.id,
        kind: p.kind,
        displayName: p.name,
        ...(p.kind === 'contact'
          ? { contactId: p.directoryId }
          : { memberId: p.directoryId }),
      })),
      expenses: [
        {
          label: trimmedTitle,
          currency: currencyValue,
          attendeeIds: includedIds,
          lines: [
            {
              label: trimmedTitle,
              amountMinor: Number(parsedTotalMinor),
              allocation: built.payload,
            },
          ],
          payments: [
            {
              participantId: payerId,
              amountMinor: Number(parsedTotalMinor),
            },
          ],
        },
      ],
    };

    const epoch = scopeEpochRef.current;

    if (preview === null) {
      if (onPreviewSplit) {
        submitLock.run(async () => {
          try {
            const ledger = await onPreviewSplit(payload);
            if (scopeEpochRef.current === epoch) setPreview(ledger);
          } catch (err: unknown) {
            if (scopeEpochRef.current === epoch) {
              setFormError(
                resolveErrorMessage(
                  err,
                  describeError,
                  m.commonSomethingWentWrong
                )
              );
            }
          }
        });
      } else {
        const localLedger = computeBillSplitLedger({
          splitCurrency: normalizedCurrency,
          expenseCurrency: normalizedCurrency,
          totalMinor: parsedTotalMinor,
          payerId,
          participantIds: people.map((p) => p.id),
          shares: built.shares,
        });
        if (localLedger) {
          setPreview(localLedger);
        } else {
          setFormError(m.commonSomethingWentWrong);
        }
      }
      return;
    }

    if (!onCreateSplit) return;
    submitLock.run(async () => {
      try {
        await onCreateSplit(payload);
        if (scopeEpochRef.current === epoch) onClose();
      } catch (err: unknown) {
        if (scopeEpochRef.current === epoch) {
          setFormError(
            resolveErrorMessage(err, describeError, m.commonSomethingWentWrong)
          );
        }
      }
    });
  };

  const canPressPrimary =
    normalizedCurrency.length > 0 && people.length >= 2 && !submitLock.isLocked;
  const amountLabel = formatMessage(
    m.financeBillSplitAmount,
    { currency: normalizedCurrency },
    locale
  );
  const nameOf = (id: string) =>
    people.find((p) => p.id === id)?.name ?? m.financeBillSplitUnnamed;

  return (
    <>
      <Sheet
        visible={visible && !pickerOpen && !discardOpen}
        onClose={handleRequestClose}
        title={m.financeBillSplitNew}
        closeLabel={m.commonClose}
        dismissDisabled={submitLock.isLocked}
        testID="bill-split-create-sheet"
        footer={
          <View style={{ gap: theme.space['2'] }}>
            {showMismatchBanner && mismatchMessage ? (
              <Banner
                testID="bill-split-shares-mismatch"
                tone="error"
                title={mismatchMessage}
              />
            ) : null}
            <Button
              testID="bill-split-create-submit"
              label={
                preview === null ? m.financeBillSplitPreview : m.commonSave
              }
              variant="primary"
              fullWidth
              loading={submitLock.isLocked}
              disabled={!canPressPrimary}
              onPress={handleSubmit}
            />
          </View>
        }
      >
        <View style={[styles.form, { gap: theme.space['3'] }]}>
          {formError ? (
            <Banner
              testID="bill-split-create-error"
              tone="error"
              title={formError}
            />
          ) : null}

          <TextField
            testID="bill-split-create-title"
            label={m.financeBillSplitName}
            placeholder={m.financeBillSplitNamePlaceholder}
            value={title}
            maxLength={BILL_SPLIT_TITLE_MAX_LENGTH}
            editable={!submitLock.isLocked}
            errorText={
              submitted && title.trim().length === 0
                ? m.financeBillSplitTitleRequired
                : undefined
            }
            onChangeText={(next) => {
              setTitle(next);
              clearPreviewAndErrors();
            }}
          />

          <FinanceAmountField
            testID="bill-split-create-amount"
            label={amountLabel}
            placeholder={m.financeBillSplitAmountPlaceholder}
            value={amount}
            showAmounts={showAmounts}
            editable={!submitLock.isLocked}
            accessibilityLabel={
              showAmounts
                ? amountLabel
                : `${amountLabel}, ${m.financeHiddenAmount}`
            }
            errorText={
              submitted && parsedTotalMinor === null
                ? m.financeInvalidAmount
                : undefined
            }
            onChangeText={(next) => {
              setAmount(next.slice(0, BILL_SPLIT_AMOUNT_MAX_LENGTH));
              clearPreviewAndErrors();
            }}
          />

          <Button
            testID="bill-split-add-person"
            label={m.financeBillSplitAddPerson}
            variant="secondary"
            icon="person-add-outline"
            disabled={
              submitLock.isLocked || people.length >= BILL_SPLIT_MAX_PEOPLE
            }
            onPress={() => setPickerOpen(true)}
          />

          {people.length >= BILL_SPLIT_MAX_PEOPLE ? (
            <Text variant="small" tone="muted">
              {m.financeBillSplitPeopleLimitReached}
            </Text>
          ) : null}

          {people.length >= 2 ? (
            <Select<BillSplitAllocationKind>
              testID="bill-split-method-select"
              label={m.financeBillSplitMethod}
              placeholder={m.financeBillSplitMethod}
              closeLabel={m.commonClose}
              value={allocation}
              options={methodOptions}
              disabled={submitLock.isLocked}
              onChange={(next) => {
                if (next === allocation) return;
                setAllocation(next);
                clearPreviewAndErrors();
              }}
            />
          ) : null}

          <BillSplitCreatePeopleSection
            enabled={enabled}
            locale={locale}
            people={people}
            excludedIds={excludedIds}
            payerId={payerId}
            disabled={submitLock.isLocked}
            submitted={submitted}
            onSelectPayer={(id) => {
              setPayerId(id);
              clearPreviewAndErrors();
            }}
            onToggleInclude={(id, included) => {
              setExcludedIds((prev) => {
                const next = new Set(prev);
                if (included) next.delete(id);
                else next.add(id);
                return next;
              });
              clearPreviewAndErrors();
            }}
          />

          <BillSplitCreateSharesSection
            enabled={enabled}
            locale={locale}
            currency={normalizedCurrency}
            minorDigits={digits}
            allocation={allocation}
            includedPeople={includedPeople}
            exactInputs={exactInputs}
            percentInputs={percentInputs}
            exactInvalidIds={exactValidation?.invalidIds ?? []}
            percentInvalidIds={percentValidation?.invalidIds ?? []}
            activeComputedShares={preview === null ? activeComputedShares : []}
            showAmounts={showAmounts}
            disabled={submitLock.isLocked}
            submitted={submitted}
            nameOf={nameOf}
            onChangeExact={(id, next) => {
              setExactInputs((prev) => ({ ...prev, [id]: next }));
              clearPreviewAndErrors();
            }}
            onChangePercent={(id, next) => {
              setPercentInputs((prev) => ({ ...prev, [id]: next }));
              clearPreviewAndErrors();
            }}
          />

          <BillSplitCreatePreviewSection
            enabled={enabled}
            locale={locale}
            currency={normalizedCurrency}
            minorDigits={digits}
            preview={preview}
            showAmounts={showAmounts}
            nameOf={nameOf}
          />
        </View>
      </Sheet>

      <BillSplitPeoplePickerSheet
        enabled={enabled}
        scopeKey={scopeKey}
        visible={pickerOpen}
        locale={locale}
        excludeKeys={excludeDirectoryKeys}
        onSearchPeople={onSearchPeople}
        describeError={describeError}
        onSelect={handleAddDirectoryPerson}
        onClose={() => setPickerOpen(false)}
      />

      <Dialog
        visible={discardOpen}
        title={m.officeDiscardTitle}
        description={m.officeDiscardMessage}
        confirmLabel={m.guestDiscardAction}
        cancelLabel={m.commonCancel}
        destructive
        onConfirm={() => {
          setDiscardOpen(false);
          onClose();
        }}
        onCancel={() => setDiscardOpen(false)}
        testID="bill-split-create-discard-dialog"
      />
    </>
  );
}

const styles = StyleSheet.create({
  form: {
    width: '100%',
  },
});
