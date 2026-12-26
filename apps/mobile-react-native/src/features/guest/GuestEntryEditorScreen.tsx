import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, ScrollView } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  DateField,
  Dialog,
  Screen,
  Select,
  TextArea,
  TextField,
  useHydratedDraft,
  useSubmitLock,
  useTheme,
  type SelectOption,
} from '../../ui';
import {
  buildEntrySourceDraft,
  formatGuestDateTime,
  normalizeUtcIso,
  parseExactGuestFinance,
  parseGuestInventoryQuantity,
} from './guestEntryHelpers';
import type {
  GuestEntryRecord,
  GuestEntrySavePayload,
  GuestFinanceCurrency,
  GuestFinanceKind,
  GuestProductKey,
} from './types';

export interface GuestEntryEditorScreenProps {
  /** Scope key; changing it resets form state and dialogs. */
  scopeKey: string;
  product: GuestProductKey;
  entry: GuestEntryRecord | null;
  /** Optional UTC ISO timestamp used as default date for new entries/timers. */
  nowIso?: string;
  /** Optional localized date/time formatter for the DateField display label. */
  formatDateTime?: (iso: string, locale: Locale) => string;
  locale?: Locale;
  onSave: (payload: GuestEntrySavePayload) => void | Promise<void>;
  onPickDateTime?: (currentIso: string | null) => Promise<string | null> | void;
  onBack?: () => void;
}

export function GuestEntryEditorScreen(props: GuestEntryEditorScreenProps) {
  return (
    <GuestEntryEditorInner
      key={`${props.scopeKey}:${props.product}:${props.entry?.id ?? 'new'}`}
      {...props}
    />
  );
}

function GuestEntryEditorInner({
  scopeKey,
  product,
  entry,
  nowIso,
  formatDateTime,
  locale = 'en',
  onSave,
  onPickDateTime,
  onBack,
}: GuestEntryEditorScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const initialDefaultIsoRef = useRef<string>(
    normalizeUtcIso(nowIso) ?? new Date().toISOString()
  );

  const sourceDraft = useMemo(
    () =>
      buildEntrySourceDraft(
        entry,
        product,
        normalizeUtcIso(nowIso) ?? initialDefaultIsoRef.current,
        locale
      ),
    [entry, locale, nowIso, product]
  );

  const editorKey = `${scopeKey}:${product}:${entry?.id ?? 'new'}`;

  const draft = useHydratedDraft({
    source: sourceDraft,
    ready: true,
    identity: editorKey,
  });
  const latestRef = useRef(draft.values);
  latestRef.current = draft.values;

  const [titleError, setTitleError] = useState<string | null>(null);
  const [numberError, setNumberError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  const saveLock = useSubmitLock();

  const financeKindOptions = useMemo<readonly SelectOption<GuestFinanceKind>[]>(
    () => [
      { value: 'expense', label: m.financeExpense },
      { value: 'income', label: m.financeIncome },
    ],
    [m]
  );

  const currencyOptions = useMemo<
    readonly SelectOption<GuestFinanceCurrency>[]
  >(
    () => [
      { value: 'VND', label: 'VND' },
      { value: 'USD', label: 'USD' },
    ],
    []
  );

  const titleLabel =
    product === 'contacts' || product === 'inventory'
      ? m.guestName
      : product === 'mail'
        ? m.mailSubject
        : m.guestTitle;

  const displayDateLabel = useMemo(() => {
    if (formatDateTime) {
      return formatDateTime(draft.values.dateIso, locale);
    }
    if (entry?.dateLabel && draft.values.dateIso === sourceDraft.dateIso) {
      return entry.dateLabel;
    }
    return formatGuestDateTime(draft.values.dateIso, locale);
  }, [
    draft.values.dateIso,
    entry?.dateLabel,
    formatDateTime,
    locale,
    sourceDraft.dateIso,
  ]);

  const handleSave = () => {
    const submitted = latestRef.current;
    const trimmedTitle = submitted.title.trim();
    if (trimmedTitle.length === 0) {
      setTitleError(m.commonRequired);
      return;
    }

    let amountMinor: bigint | null | undefined;
    let quantity: number | null | undefined;

    if (product === 'finance') {
      const parsed = parseExactGuestFinance(
        submitted.numberText,
        submitted.currency,
        locale
      );
      if (parsed === null) {
        setNumberError(m.financeInvalidAmount);
        return;
      }
      amountMinor = submitted.financeKind === 'expense' ? -parsed : parsed;
    } else if (product === 'inventory') {
      const parsedQuantity = parseGuestInventoryQuantity(submitted.numberText);
      if (parsedQuantity === null) {
        setNumberError(m.guestInvalidQuantity);
        return;
      }
      quantity = parsedQuantity;
    }

    const savedDateIso =
      product === 'timer' && !entry
        ? (normalizeUtcIso(nowIso) ?? new Date().toISOString())
        : (normalizeUtcIso(submitted.dateIso) ??
          normalizeUtcIso(nowIso) ??
          initialDefaultIsoRef.current);

    setTitleError(null);
    setNumberError(null);
    setSaveError(null);
    saveLock.run(async () => {
      try {
        await onSave({
          id: entry?.id,
          product,
          title: trimmedTitle,
          details: submitted.details,
          extra: submitted.extra.trim(),
          amountMinor,
          currency: product === 'finance' ? submitted.currency : undefined,
          quantity,
          dateIso: savedDateIso,
          extraFields: entry?.extraFields,
        });
        if (mountedRef.current && latestRef.current === submitted) {
          draft.reset(submitted);
        }
      } catch {
        if (mountedRef.current) {
          setSaveError(m.guestStorageError);
        }
      }
    });
  };

  const handleBack = () => {
    if (!onBack || saveLock.isLocked) return;
    if (draft.isDirty) {
      setConfirmDiscardOpen(true);
      return;
    }
    onBack();
  };

  const handleBackRef = useRef(handleBack);
  handleBackRef.current = handleBack;

  useEffect(() => {
    if (!onBack || typeof BackHandler?.addEventListener !== 'function') return;
    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      () => {
        handleBackRef.current();
        return true;
      }
    );
    return () => subscription.remove();
  }, [onBack]);

  return (
    <Screen
      title={entry ? titleLabel : m.guestNew}
      onBack={onBack ? handleBack : undefined}
      backLabel={m.navBack}
      avoidKeyboard
    >
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          paddingHorizontal: theme.mobile.gutter,
          paddingVertical: theme.space['4'],
          gap: theme.space['3'],
        }}
      >
        {saveError ? (
          <Banner testID="guest-editor-error" title={saveError} tone="error" />
        ) : null}

        <TextField
          testID="guest-editor-title"
          label={titleLabel}
          placeholder={titleLabel}
          maxLength={240}
          autoCorrect={false}
          editable={!saveLock.isLocked}
          value={draft.values.title}
          errorText={titleError ?? undefined}
          onChangeText={(next) => {
            setTitleError(null);
            draft.updateField('title', next);
          }}
        />

        {product === 'contacts' || product === 'mail' ? (
          <TextField
            testID="guest-editor-extra"
            label={product === 'contacts' ? m.guestContact : m.mailTo}
            placeholder={product === 'contacts' ? m.guestContact : m.mailTo}
            autoCorrect={false}
            editable={!saveLock.isLocked}
            value={draft.values.extra}
            onChangeText={(next) => draft.updateField('extra', next)}
          />
        ) : null}

        {product === 'finance' ? (
          <>
            <Select<GuestFinanceKind>
              key={`${editorKey}:kind`}
              testID="guest-editor-finance-kind"
              label={m.financeType}
              placeholder={m.financeType}
              closeLabel={m.commonClose}
              disabled={saveLock.isLocked}
              value={draft.values.financeKind}
              options={financeKindOptions}
              onChange={(next) => draft.updateField('financeKind', next)}
            />
            <Select<GuestFinanceCurrency>
              key={`${editorKey}:currency`}
              testID="guest-editor-currency"
              label={m.financeWalletCurrency}
              placeholder={m.financeWalletSelectCurrency}
              closeLabel={m.commonClose}
              disabled={saveLock.isLocked}
              value={draft.values.currency}
              options={currencyOptions}
              onChange={(next) => draft.updateField('currency', next)}
            />
          </>
        ) : null}

        {product === 'finance' || product === 'inventory' ? (
          <TextField
            testID="guest-editor-number"
            label={product === 'finance' ? m.financeAmount : m.guestQuantity}
            placeholder={
              product === 'finance' && draft.values.currency === 'USD'
                ? '0.00'
                : '0'
            }
            autoCorrect={false}
            editable={!saveLock.isLocked}
            keyboardType={
              product === 'finance' && draft.values.currency === 'USD'
                ? 'decimal-pad'
                : 'number-pad'
            }
            value={draft.values.numberText}
            errorText={numberError ?? undefined}
            onChangeText={(next) => {
              setNumberError(null);
              draft.updateField('numberText', next);
            }}
          />
        ) : null}

        {(product === 'finance' || product === 'calendar') && onPickDateTime ? (
          <DateField
            testID="guest-editor-date"
            label={m.calendarTitle}
            placeholder={m.placeholderSelectDate}
            disabled={saveLock.isLocked}
            value={displayDateLabel}
            onPress={async () => {
              if (saveLock.isLocked) return;
              try {
                const picked = await onPickDateTime(draft.values.dateIso);
                if (!mountedRef.current || typeof picked !== 'string') return;
                const normalized = normalizeUtcIso(picked);
                if (normalized) {
                  draft.updateField('dateIso', normalized);
                }
              } catch {
                // Picker cancelled or unavailable; keep the current date.
              }
            }}
          />
        ) : null}

        <TextArea
          testID="guest-editor-details"
          label={m.guestDetails}
          placeholder={m.guestDetails}
          editable={!saveLock.isLocked}
          minHeight={product === 'documents' ? 200 : 96}
          value={draft.values.details}
          onChangeText={(next) => draft.updateField('details', next)}
        />

        <Button
          testID="guest-editor-save"
          label={product === 'timer' && !entry ? m.timerStart : m.commonSave}
          variant="primary"
          loading={saveLock.isLocked}
          disabled={saveLock.isLocked}
          onPress={handleSave}
          fullWidth
        />
      </ScrollView>

      <Dialog
        visible={confirmDiscardOpen}
        title={m.guestDiscard}
        confirmLabel={m.guestDiscardAction}
        cancelLabel={m.commonCancel}
        destructive
        onConfirm={() => {
          draft.reset(sourceDraft);
          setConfirmDiscardOpen(false);
          onBack?.();
        }}
        onCancel={() => setConfirmDiscardOpen(false)}
        testID="guest-editor-discard-dialog"
      />
    </Screen>
  );
}
