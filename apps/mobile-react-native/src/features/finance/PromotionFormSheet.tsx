import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  Dialog,
  IconButton,
  Sheet,
  Tabs,
  TextArea,
  TextField,
  useSubmitLock,
  useTheme,
} from '../../ui';
import { FinanceAmountField } from './FinanceAmountField';
import { useScopedDraft } from './financeHelpers';
import {
  formatPromotionCanonicalValue,
  formatPromotionDraftValue,
  parsePromotionMaxUses,
  parsePromotionValue,
  PROMOTION_CODE_MAX_LENGTH,
  PROMOTION_DESCRIPTION_MAX_LENGTH,
  PROMOTION_NAME_MAX_LENGTH,
  resolvePromotionErrorMessage,
} from './promotionLogic';
import type {
  FinancePromotionRecord,
  PromotionDiscountUnit,
  PromotionFormDraft,
  PromotionSavePayload,
} from './promotionTypes';

export interface PromotionFormSheetProps {
  /** Required account + workspace scope key; resets draft when changed. */
  scopeKey: string;
  visible: boolean;
  locale?: Locale;
  currency: string;
  promotion?: FinancePromotionRecord | null;
  showAmounts?: boolean;
  /** Mirrors Flutter `delete_inventory` permission (edit mode only). */
  canDelete?: boolean;
  onSave?: (payload: PromotionSavePayload) => void | Promise<void>;
  onRequestDelete?: (promotion: FinancePromotionRecord) => void;
  describeError?: (error: unknown) => string | null | undefined;
  onClose: () => void;
}

export function PromotionFormSheet(props: PromotionFormSheetProps) {
  return <PromotionFormSheetBody key={props.scopeKey} {...props} />;
}

function PromotionFormSheetBody({
  scopeKey,
  visible,
  locale = 'en',
  currency,
  promotion = null,
  showAmounts = false,
  canDelete = false,
  onSave,
  onRequestDelete,
  describeError,
  onClose,
}: PromotionFormSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const normalizedCurrency = currency.trim().toUpperCase();
  const isEditing = promotion !== null;
  // Never place a hidden fixed-amount value into an input field or label.
  const hideStoredAmount =
    promotion !== null && !promotion.useRatio && !showAmounts;

  const sourceDraft = useMemo<PromotionFormDraft>(
    () =>
      promotion
        ? {
            name: promotion.name,
            code: promotion.code,
            unit: promotion.useRatio ? 'percentage' : 'currency',
            value: hideStoredAmount
              ? ''
              : formatPromotionDraftValue(
                  promotion,
                  normalizedCurrency,
                  locale
                ),
            maxUses:
              promotion.maxUses === null ? '' : String(promotion.maxUses),
            description: promotion.description ?? '',
          }
        : {
            name: '',
            code: '',
            unit: 'percentage',
            value: '',
            maxUses: '',
            description: '',
          },
    [promotion, normalizedCurrency, hideStoredAmount, locale]
  );

  const identity = `${scopeKey}:${visible ? (promotion?.id ?? 'new-promotion') : 'closed'}`;
  const draft = useScopedDraft({
    source: sourceDraft,
    ready: visible,
    identity,
  });
  const latestRef = useRef(draft.values);
  latestRef.current = draft.values;

  const [submitted, setSubmitted] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [discardOpen, setDiscardOpen] = useState(false);

  const scopeEpochRef = useRef(0);
  const userEditVersionRef = useRef(0);

  useEffect(() => {
    return () => {
      scopeEpochRef.current += 1;
    };
  }, []);

  useEffect(() => {
    scopeEpochRef.current += 1;
    userEditVersionRef.current += 1;
    setSubmitted(false);
    setFormError(null);
    setDiscardOpen(false);
  }, [scopeKey, promotion?.id, visible]);

  const saveLock = useSubmitLock();

  const handleRequestClose = () => {
    if (saveLock.isLocked) return;
    if (draft.isDirty) {
      setDiscardOpen(true);
      return;
    }
    onClose();
  };

  useEffect(() => {
    if (!visible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (discardOpen) {
        setDiscardOpen(false);
        return true;
      }
      if (saveLock.isLocked) return true;
      if (draft.isDirty) {
        setDiscardOpen(true);
        return true;
      }
      onClose();
      return true;
    });
    return () => sub.remove();
  }, [visible, discardOpen, draft.isDirty, saveLock.isLocked, onClose]);

  const isPercent = draft.values.unit === 'percentage';
  const keepingHiddenAmount =
    hideStoredAmount && !isPercent && draft.values.value.trim().length === 0;
  const parsedValue = keepingHiddenAmount
    ? formatPromotionCanonicalValue(promotion!, normalizedCurrency)
    : parsePromotionValue(
        draft.values.value,
        isPercent,
        normalizedCurrency,
        locale
      );
  const parsedMaxUses = parsePromotionMaxUses(draft.values.maxUses);

  const nameError =
    submitted && draft.values.name.trim().length === 0
      ? m.financePromotionNameRequired
      : undefined;
  const codeError =
    submitted && draft.values.code.trim().length === 0
      ? m.financePromotionCodeRequired
      : undefined;
  const valueError =
    submitted && parsedValue === null
      ? isPercent
        ? m.financePromotionValueInvalid
        : m.financePromotionAmountInvalid
      : undefined;
  const maxUsesError = parsedMaxUses.valid
    ? undefined
    : m.financePromotionMaxUsesInvalid;

  const updateUserField = <K extends keyof PromotionFormDraft>(
    key: K,
    value: PromotionFormDraft[K]
  ) => {
    userEditVersionRef.current += 1;
    draft.updateField(key, value);
    setFormError(null);
  };

  const handleSave = () => {
    setSubmitted(true);
    setFormError(null);

    const current = latestRef.current;
    const trimmedName = current.name.trim();
    const trimmedCode = current.code.trim();
    const useRatio = current.unit === 'percentage';
    const nextValue =
      hideStoredAmount && !useRatio && current.value.trim().length === 0
        ? formatPromotionCanonicalValue(promotion!, normalizedCurrency)
        : parsePromotionValue(
            current.value,
            useRatio,
            normalizedCurrency,
            locale
          );
    const nextMax = parsePromotionMaxUses(current.maxUses);

    if (
      trimmedName.length === 0 ||
      trimmedCode.length === 0 ||
      nextValue === null ||
      !nextMax.valid ||
      !onSave
    ) {
      return;
    }

    const trimmedDesc = current.description.trim();
    const description =
      trimmedDesc.length === 0 ? (isEditing ? '' : undefined) : trimmedDesc;
    const payload: PromotionSavePayload = {
      ...(promotion ? { id: promotion.id } : {}),
      name: trimmedName,
      code: trimmedCode,
      ...(description !== undefined ? { description } : {}),
      value: nextValue,
      unit: current.unit,
      max_uses: nextMax.value,
    };

    const epoch = scopeEpochRef.current;
    const editVersion = userEditVersionRef.current;
    saveLock.run(async () => {
      try {
        await onSave(payload);
        if (
          scopeEpochRef.current === epoch &&
          userEditVersionRef.current === editVersion
        ) {
          draft.reset(latestRef.current);
          onClose();
        }
      } catch (err: unknown) {
        if (scopeEpochRef.current === epoch) {
          setFormError(
            resolvePromotionErrorMessage(
              err,
              describeError,
              m.commonSomethingWentWrong
            )
          );
        }
      }
    });
  };

  const amountValueLabel = `${m.financePromotionValue} (${normalizedCurrency})`;

  return (
    <>
      <Sheet
        visible={visible && !discardOpen}
        onClose={handleRequestClose}
        title={isEditing ? m.financePromotionEdit : m.financePromotionNew}
        closeLabel={m.commonClose}
        dismissDisabled={saveLock.isLocked}
        testID="promotion-form-sheet"
        footer={
          <Button
            testID="promotion-save"
            label={m.commonSave}
            variant="primary"
            fullWidth
            loading={saveLock.isLocked}
            disabled={saveLock.isLocked}
            onPress={handleSave}
          />
        }
      >
        <View style={[styles.form, { gap: theme.space['3'] }]}>
          {isEditing && canDelete && onRequestDelete && promotion ? (
            <View style={styles.deleteBar}>
              <IconButton
                testID="promotion-delete"
                icon="trash-outline"
                variant="destructive"
                accessibilityLabel={m.commonDelete}
                disabled={saveLock.isLocked}
                onPress={() => onRequestDelete(promotion)}
              />
            </View>
          ) : null}

          {formError ? (
            <Banner
              testID="promotion-form-error"
              tone="error"
              title={formError}
            />
          ) : null}

          <TextField
            testID="promotion-name"
            label={m.financePromotionName}
            placeholder={m.financePromotionNamePlaceholder}
            value={draft.values.name}
            maxLength={PROMOTION_NAME_MAX_LENGTH}
            editable={!saveLock.isLocked}
            errorText={nameError}
            onChangeText={(next) => updateUserField('name', next)}
          />

          <TextField
            testID="promotion-code"
            label={m.financePromotionCode}
            placeholder={m.financePromotionCodePlaceholder}
            value={draft.values.code}
            maxLength={PROMOTION_CODE_MAX_LENGTH}
            autoCapitalize="characters"
            autoCorrect={false}
            editable={!saveLock.isLocked}
            errorText={codeError}
            onChangeText={(next) => updateUserField('code', next)}
          />

          <Tabs<PromotionDiscountUnit>
            testID="promotion-unit"
            value={draft.values.unit}
            onChange={(next) => {
              if (saveLock.isLocked) return;
              if (
                !showAmounts &&
                draft.values.unit === 'currency' &&
                next === 'percentage'
              ) {
                updateUserField('value', '');
              }
              updateUserField('unit', next);
            }}
            items={[
              { key: 'percentage', label: m.financePromotionPercent },
              { key: 'currency', label: m.financePromotionAmount },
            ]}
          />

          {isPercent ? (
            <TextField
              testID="promotion-value"
              label={`${m.financePromotionValue} (%)`}
              placeholder={m.financePromotionPercentPlaceholder}
              value={draft.values.value}
              keyboardType="numbers-and-punctuation"
              editable={!saveLock.isLocked}
              errorText={valueError}
              onChangeText={(next) => updateUserField('value', next)}
            />
          ) : (
            <FinanceAmountField
              testID="promotion-value"
              label={amountValueLabel}
              placeholder={
                hideStoredAmount && draft.values.value.length === 0
                  ? m.financeHiddenAmount
                  : m.financeBillSplitAmountPlaceholder
              }
              value={draft.values.value}
              showAmounts={showAmounts}
              editable={!saveLock.isLocked}
              accessibilityLabel={
                showAmounts
                  ? amountValueLabel
                  : `${amountValueLabel}, ${m.financeHiddenAmount}`
              }
              errorText={valueError}
              onChangeText={(next) => updateUserField('value', next)}
            />
          )}

          <TextField
            testID="promotion-max-uses"
            label={m.financePromotionMaxUses}
            placeholder={m.financePromotionMaxUsesPlaceholder}
            value={draft.values.maxUses}
            keyboardType="number-pad"
            editable={!saveLock.isLocked}
            errorText={maxUsesError}
            onChangeText={(next) => updateUserField('maxUses', next)}
          />

          <TextArea
            testID="promotion-description"
            label={m.financeDescription}
            placeholder={m.financePromotionDescriptionPlaceholder}
            value={draft.values.description}
            maxLength={PROMOTION_DESCRIPTION_MAX_LENGTH}
            editable={!saveLock.isLocked}
            onChangeText={(next) => updateUserField('description', next)}
          />
        </View>
      </Sheet>

      <Dialog
        visible={discardOpen}
        title={m.officeDiscardTitle}
        description={m.officeDiscardMessage}
        confirmLabel={m.guestDiscardAction}
        cancelLabel={m.commonCancel}
        destructive
        onConfirm={() => {
          draft.reset(sourceDraft);
          setDiscardOpen(false);
          onClose();
        }}
        onCancel={() => setDiscardOpen(false)}
        testID="promotion-discard-dialog"
      />
    </>
  );
}

const styles = StyleSheet.create({
  form: {
    width: '100%',
  },
  deleteBar: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
});
