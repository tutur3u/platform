import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  Checkbox,
  DateField,
  SearchField,
  Select,
  Sheet,
  Text,
  TextArea,
  TextField,
  useHydratedDraft,
  useTheme,
  type SelectOption,
  useScopedSubmitLock,
} from '../../ui';
import { formatInventoryDate, parseInventoryDateMs } from './formatters';
import type {
  InventoryOption,
  InventorySalesPeriod,
  InventorySalesPeriodDraft,
  InventorySalesPeriodScope,
} from './types';

export interface InventorySalesPeriodSheetProps {
  visible: boolean;
  /** Required account and workspace scope key; changing it closes the sheet, drops drafts, and ignores late answers. */
  scopeKey: string;
  locale?: Locale;
  canManage?: boolean;
  initialPeriod: InventorySalesPeriod | null;
  products: readonly InventoryOption[];
  saving?: boolean;
  onClose: () => void;
  onSave?: (draft: InventorySalesPeriodDraft) => void | Promise<void>;
  onSaveError?: (error: unknown) => void;
  onPickDate?: (
    field: 'startsAt' | 'endsAt',
    current: string | null,
    apply: (isoDate: string) => void
  ) => void;
}

interface SalesPeriodDraftState {
  name: string;
  notes: string;
  startsAt: string | null;
  endsAt: string | null;
  scope: InventorySalesPeriodScope;
  productIds: readonly string[];
}

const KNOWN_PERIOD_KEYS = new Set([
  'id',
  'name',
  'description',
  'startsAt',
  'endsAt',
  'productScope',
  'productIds',
]);

function extractHiddenPeriodFields(
  period: InventorySalesPeriod | null
): Record<string, unknown> {
  if (!period) return {};
  const extra: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(period)) {
    if (!KNOWN_PERIOD_KEYS.has(key) && value !== undefined) {
      extra[key] = value;
    }
  }
  return extra;
}

function buildSourcePeriod(
  period: InventorySalesPeriod | null
): SalesPeriodDraftState {
  return {
    name: period?.name ?? '',
    notes: period?.description ?? '',
    startsAt: period?.startsAt ?? null,
    endsAt: period?.endsAt ?? null,
    scope: period?.productScope ?? 'all',
    productIds: period?.productIds ?? [],
  };
}

export function InventorySalesPeriodSheet({
  visible,
  scopeKey,
  locale = 'en',
  canManage = true,
  initialPeriod,
  products,
  saving = false,
  onClose,
  onSave,
  onSaveError,
  onPickDate,
}: InventorySalesPeriodSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const sourceDraft = useMemo(
    () => buildSourcePeriod(initialPeriod),
    [initialPeriod]
  );
  const identity = `${scopeKey}::${visible ? (initialPeriod?.id ?? 'new') : 'closed'}`;

  const { values, setValues, updateField, reset } =
    useHydratedDraft<SalesPeriodDraftState>({
      source: sourceDraft,
      ready: visible,
      identity,
    });

  const [productSearch, setProductSearch] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const prevScopeRef = useRef(scopeKey);
  const prevIdentityRef = useRef(identity);
  const dateVersionRef = useRef(0);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const scopeChanged = prevScopeRef.current !== scopeKey;
    const identityChanged = prevIdentityRef.current !== identity;
    if (!scopeChanged && !identityChanged) return;
    prevScopeRef.current = scopeKey;
    prevIdentityRef.current = identity;
    dateVersionRef.current += 1;
    setProductSearch('');
    setValidationError(null);
    setSubmitError(null);
    if (scopeChanged) {
      if (visible) {
        reset(sourceDraft);
        onCloseRef.current();
      } else {
        reset(buildSourcePeriod(null));
      }
    }
  }, [identity, reset, scopeKey, sourceDraft, visible]);

  const { isLocked, run } = useScopedSubmitLock({
    scopeToken: identity,
    locked: saving,
    onError: (error) => {
      setSubmitError(
        error instanceof Error && error.message.trim().length > 0
          ? error.message
          : m.commonSomethingWentWrong
      );
      onSaveError?.(error);
    },
  });

  const scopeOptions = useMemo<
    readonly SelectOption<InventorySalesPeriodScope>[]
  >(
    () => [
      { value: 'all', label: m.inventorySalesPeriodScopeAll },
      { value: 'allowlist', label: m.inventorySalesPeriodScopeAllowlist },
      { value: 'blocklist', label: m.inventorySalesPeriodScopeBlocklist },
    ],
    [
      m.inventorySalesPeriodScopeAll,
      m.inventorySalesPeriodScopeAllowlist,
      m.inventorySalesPeriodScopeBlocklist,
    ]
  );

  const filteredProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    if (!q) return products;
    return products.filter((p) => p.name.toLowerCase().includes(q));
  }, [productSearch, products]);

  const handleSave = () => {
    if (!canManage) return;
    setValidationError(null);
    setSubmitError(null);
    const trimmedName = values.name.trim();
    if (!trimmedName) {
      setValidationError(m.inventorySalesPeriodNameRequired);
      return;
    }
    const startMs = parseInventoryDateMs(values.startsAt);
    const endMs = parseInventoryDateMs(values.endsAt);
    if (startMs !== null && endMs !== null && startMs > endMs) {
      setValidationError(m.inventorySalesPeriodDateInvalid);
      return;
    }
    if (values.scope !== 'all' && values.productIds.length === 0) {
      setValidationError(m.inventorySalesPeriodProductsRequired);
      return;
    }
    if (!onSave) return;

    const hiddenFields = extractHiddenPeriodFields(initialPeriod);
    const draft: InventorySalesPeriodDraft = {
      ...hiddenFields,
      id: initialPeriod?.id,
      name: trimmedName,
      description: values.notes.trim().length > 0 ? values.notes.trim() : null,
      startsAt: values.startsAt,
      endsAt: values.endsAt,
      productScope: values.scope,
      productIds: values.scope === 'all' ? [] : values.productIds,
    };

    run(async (isCurrent) => {
      await onSave(draft);
      if (!isCurrent()) return;
      onCloseRef.current();
    });
  };

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={
        initialPeriod
          ? m.inventorySalesPeriodEditTitle
          : m.inventorySalesPeriodCreateTitle
      }
      closeLabel={m.commonClose}
      dismissDisabled={isLocked}
      testID="inventory-period-editor-sheet"
      footer={
        canManage ? (
          <Button
            label={
              initialPeriod
                ? m.inventorySalesPeriodSave
                : m.inventorySalesPeriodCreate
            }
            loading={isLocked}
            disabled={isLocked}
            onPress={handleSave}
            fullWidth
            testID="inventory-period-save"
          />
        ) : undefined
      }
    >
      <View key={identity} style={{ gap: theme.space['3'] }}>
        {validationError || submitError ? (
          <Banner
            tone="error"
            title={validationError ?? submitError ?? ''}
            testID="inventory-period-validation-error"
          />
        ) : null}

        <TextField
          label={m.inventorySalesPeriodName}
          value={values.name}
          editable={canManage}
          onChangeText={(next) => updateField('name', next)}
          placeholder={m.inventorySalesPeriodNamePlaceholder}
          maxLength={120}
          testID="inventory-period-name"
        />

        <DateField
          label={m.inventorySalesPeriodStartsAt}
          value={
            values.startsAt
              ? formatInventoryDate(values.startsAt, locale)
              : null
          }
          placeholder={m.inventorySalesPeriodNoDate}
          disabled={!canManage}
          onPress={() => {
            const captured = dateVersionRef.current;
            onPickDate?.('startsAt', values.startsAt, (isoDate) => {
              if (dateVersionRef.current !== captured) return;
              updateField('startsAt', isoDate);
            });
          }}
          testID="inventory-period-starts-at"
        />

        <DateField
          label={m.inventorySalesPeriodEndsAt}
          value={
            values.endsAt ? formatInventoryDate(values.endsAt, locale) : null
          }
          placeholder={m.inventorySalesPeriodNoDate}
          disabled={!canManage}
          onPress={() => {
            const captured = dateVersionRef.current;
            onPickDate?.('endsAt', values.endsAt, (isoDate) => {
              if (dateVersionRef.current !== captured) return;
              updateField('endsAt', isoDate);
            });
          }}
          testID="inventory-period-ends-at"
        />

        <TextArea
          label={m.inventorySalesPeriodNotes}
          value={values.notes}
          editable={canManage}
          onChangeText={(next) => updateField('notes', next)}
          placeholder={m.inventorySalesPeriodNotesPlaceholder}
          maxLength={500}
          testID="inventory-period-notes"
        />

        <Select<InventorySalesPeriodScope>
          label={m.inventorySalesPeriodProductRules}
          helperText={m.inventorySalesPeriodProductRulesDescription}
          value={values.scope}
          options={scopeOptions}
          placeholder={m.inventorySalesPeriodProductRules}
          closeLabel={m.commonClose}
          disabled={!canManage}
          onChange={(next) => updateField('scope', next)}
          testID="inventory-period-scope"
        />

        {values.scope !== 'all' ? (
          <View style={{ gap: theme.space['2'] }}>
            <SearchField
              value={productSearch}
              onChangeText={setProductSearch}
              placeholder={m.inventorySalesPeriodSearchProducts}
              clearLabel={m.commonClearSearch}
              testID="inventory-period-product-search"
            />
            {filteredProducts.map((product) => {
              const checked = values.productIds.includes(product.id);
              return (
                <Checkbox
                  key={product.id}
                  label={product.name}
                  checked={checked}
                  disabled={!canManage}
                  onChange={(next) =>
                    setValues((prev) => ({
                      ...prev,
                      productIds: next
                        ? [...prev.productIds, product.id]
                        : prev.productIds.filter((id) => id !== product.id),
                    }))
                  }
                  testID={`inventory-period-product-${product.id}`}
                />
              );
            })}
            <Text variant="small" tone="muted">
              {formatMessage(
                m.inventorySalesPeriodProductsSelected,
                { count: values.productIds.length },
                locale
              )}
            </Text>
          </View>
        ) : null}
      </View>
    </Sheet>
  );
}
