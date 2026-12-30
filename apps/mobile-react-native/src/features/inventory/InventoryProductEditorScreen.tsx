import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { toAmountInputText } from '../../logic/finance/amountExpression';
import {
  Banner,
  Button,
  Screen,
  ScreenStateGate,
  Select,
  TextArea,
  TextField,
  useHydratedDraft,
  useTheme,
  type ScreenStatus,
  type SelectOption,
  useScopedSubmitLock,
} from '../../ui';
import {
  InventoryStockRowsEditor,
  parseInventoryStockRows,
  type StockDraftRow,
} from './InventoryStockRowsEditor';
import type {
  InventoryOption,
  InventoryProduct,
  InventoryProductDraft,
  InventoryProductStockInput,
} from './types';

export interface InventoryProductEditorScreenProps {
  /** Required account and workspace scope key; changing it resets all form state, sheets, and pending saves. */
  scopeKey: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  currency: string;
  stockFirst?: boolean;
  saving?: boolean;
  canManage?: boolean;
  canAdjustStock?: boolean;
  initialProduct?: InventoryProduct | null;
  categories: readonly InventoryOption[];
  owners: readonly InventoryOption[];
  manufacturers: readonly InventoryOption[];
  financeCategories: readonly InventoryOption[];
  warehouses: readonly InventoryOption[];
  units: readonly InventoryOption[];
  onSaveProduct?: (draft: InventoryProductDraft) => void | Promise<void>;
  onSaveStockOnly?: (
    rows: readonly InventoryProductStockInput[]
  ) => void | Promise<void>;
  onSaveError?: (error: unknown) => void;
  onRetry?: () => void;
  onBack?: () => void;
}

interface ProductEditorDraftState {
  name: string;
  description: string;
  usage: string;
  categoryId: string;
  ownerId: string;
  manufacturerId: string;
  financeCategoryId: string;
  stockRows: StockDraftRow[];
}

const KNOWN_PRODUCT_KEYS = new Set([
  'id',
  'name',
  'description',
  'usage',
  'categoryId',
  'categoryName',
  'manufacturerId',
  'manufacturerName',
  'ownerId',
  'ownerName',
  'financeCategoryId',
  'financeCategoryName',
  'stockRows',
]);

function extractHiddenFields(
  product?: InventoryProduct | null
): Record<string, unknown> {
  if (!product) return {};
  const extra: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(product)) {
    if (!KNOWN_PRODUCT_KEYS.has(key) && value !== undefined) {
      extra[key] = value;
    }
  }
  return extra;
}

function buildInitialStockRows(
  product?: InventoryProduct | null,
  locale: Locale = 'en'
): StockDraftRow[] {
  if (!product || product.stockRows.length === 0) return [];
  const decimal = locale === 'vi' ? ',' : '.';
  return product.stockRows.map((row, idx) => ({
    key: `stock-${idx}`,
    warehouseId: row.warehouseId,
    unitId: row.unitId,
    amount:
      row.amount === null ? '' : toAmountInputText(String(row.amount), decimal),
    minAmount:
      row.minAmount === null
        ? '0'
        : toAmountInputText(String(row.minAmount), decimal),
    price: toAmountInputText(String(row.price), decimal),
  }));
}

function buildSourceDraft(
  product?: InventoryProduct | null,
  locale: Locale = 'en'
): ProductEditorDraftState {
  return {
    name: product?.name ?? '',
    description: product?.description ?? '',
    usage: product?.usage ?? '',
    categoryId: product?.categoryId ?? '',
    ownerId: product?.ownerId ?? '',
    manufacturerId: product?.manufacturerId ?? '',
    financeCategoryId: product?.financeCategoryId ?? '',
    stockRows: buildInitialStockRows(product, locale),
  };
}

export function InventoryProductEditorScreen({
  scopeKey,
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  currency,
  stockFirst = false,
  saving = false,
  canManage = true,
  canAdjustStock = false,
  initialProduct,
  categories,
  owners,
  manufacturers,
  financeCategories,
  warehouses,
  units,
  onSaveProduct,
  onSaveStockOnly,
  onSaveError,
  onRetry,
  onBack,
}: InventoryProductEditorScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const isNoPermission = status === 'no-permission';

  const sourceDraft = useMemo(
    () => buildSourceDraft(initialProduct, locale),
    [initialProduct, locale]
  );
  const draftIdentity = `${scopeKey}::${initialProduct?.id ?? 'new'}::${stockFirst ? 'stock' : 'product'}`;
  const lockScope = `${draftIdentity}::${isNoPermission ? 'denied' : 'ok'}`;

  const { values, setValues, updateField, reset } =
    useHydratedDraft<ProductEditorDraftState>({
      source: sourceDraft,
      ready: status !== 'loading',
      identity: draftIdentity,
    });

  const nextRowKeyRef = useRef(
    Math.max(1, initialProduct?.stockRows.length ?? 0)
  );
  const prevIdentityRef = useRef(draftIdentity);
  const prevNoPermissionRef = useRef(isNoPermission);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    const identityChanged = prevIdentityRef.current !== draftIdentity;
    const deniedChanged = prevNoPermissionRef.current !== isNoPermission;
    if (!identityChanged && !deniedChanged) return;
    prevIdentityRef.current = draftIdentity;
    prevNoPermissionRef.current = isNoPermission;
    setValidationError(null);
    setSubmitError(null);
    if (identityChanged) {
      nextRowKeyRef.current = Math.max(
        1,
        initialProduct?.stockRows.length ?? 0
      );
      reset(
        status === 'loading' ? buildSourceDraft(null, locale) : sourceDraft
      );
    }
  }, [
    draftIdentity,
    initialProduct?.stockRows.length,
    isNoPermission,
    locale,
    reset,
    sourceDraft,
    status,
  ]);

  const { isLocked, run } = useScopedSubmitLock({
    scopeToken: lockScope,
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

  // Stock rows show for Adjust Stock and for creating a product with stock-adjust permission.
  // Editing an existing product never renders or sends stock rows.
  const showStock = stockFirst || (!initialProduct && canAdjustStock);
  const editable = stockFirst ? canManage && canAdjustStock : canManage;

  const categoryOptions = useMemo<readonly SelectOption<string>[]>(
    () => categories.map((c) => ({ value: c.id, label: c.name })),
    [categories]
  );
  const ownerOptions = useMemo<readonly SelectOption<string>[]>(
    () => owners.map((o) => ({ value: o.id, label: o.name })),
    [owners]
  );
  const manufacturerOptions = useMemo<readonly SelectOption<string>[]>(
    () => [
      { value: '', label: m.inventoryNoLinkedManufacturer },
      ...manufacturers.map((item) => ({ value: item.id, label: item.name })),
    ],
    [m.inventoryNoLinkedManufacturer, manufacturers]
  );
  const financeCategoryOptions = useMemo<readonly SelectOption<string>[]>(
    () => [
      { value: '', label: m.inventoryNoLinkedFinanceCategory },
      ...financeCategories.map((item) => ({
        value: item.id,
        label: item.name,
      })),
    ],
    [financeCategories, m.inventoryNoLinkedFinanceCategory]
  );

  const parseStockRows = (): InventoryProductStockInput[] | null => {
    const result = parseInventoryStockRows(
      values.stockRows,
      {
        validationError: m.inventoryProductValidationError,
        priceRequired: m.inventoryProductPriceRequired,
        wholeNumber: m.inventoryProductWholeNumber,
        numberInvalid: m.inventoryProductNumberInvalid,
      },
      { allowFractional: stockFirst, locale, currency }
    );
    if (result.error !== null) {
      setValidationError(result.error);
      return null;
    }
    return result.rows;
  };

  const handleSave = () => {
    if (!editable || isNoPermission) return;
    setValidationError(null);
    setSubmitError(null);

    if (stockFirst) {
      if (!canAdjustStock || !onSaveStockOnly) return;
      const parsed = parseStockRows();
      if (!parsed) return;
      run(() => onSaveStockOnly(parsed));
      return;
    }

    const trimmedName = values.name.trim();
    if (!trimmedName) {
      setValidationError(m.inventoryProductNameRequired);
      return;
    }
    if (!values.ownerId) {
      setValidationError(m.inventoryProductOwnerRequired);
      return;
    }
    if (!values.categoryId) {
      setValidationError(m.inventoryProductCategoryRequired);
      return;
    }

    let parsedStock: InventoryProductStockInput[] | undefined;
    if (!initialProduct && canAdjustStock) {
      const parsed = parseStockRows();
      if (!parsed) return;
      parsedStock = parsed;
    }
    if (!onSaveProduct) return;

    const hiddenFields = extractHiddenFields(initialProduct);
    const draft: InventoryProductDraft = {
      ...hiddenFields,
      id: initialProduct?.id,
      name: trimmedName,
      description:
        values.description.trim().length > 0 ? values.description.trim() : null,
      usage: values.usage.trim().length > 0 ? values.usage.trim() : null,
      categoryId: values.categoryId,
      ownerId: values.ownerId,
      manufacturerId: values.manufacturerId || null,
      financeCategoryId: values.financeCategoryId || null,
      ...(parsedStock !== undefined ? { stockRows: parsedStock } : {}),
    };

    run(() => onSaveProduct(draft));
  };

  const title = isNoPermission
    ? m.inventoryProductsLabel
    : stockFirst
      ? m.inventoryAdjustStock
      : initialProduct
        ? m.inventoryEditProduct
        : m.inventoryCreateProduct;

  return (
    <Screen title={title} onBack={onBack} backLabel={m.navBack}>
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={!isNoPermission && initialProduct != null}
        errorBanner={isNoPermission ? null : (submitError ?? errorBanner)}
        emptyIcon="cube-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.inventoryItemsEmptyTitle,
          errorTitle: m.commonSomethingWentWrong,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <ScrollView
          key={draftIdentity}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            padding: theme.mobile.gutter,
            paddingBottom: theme.space['8'],
            gap: theme.space['3'],
          }}
        >
          {validationError ? (
            <Banner
              tone="error"
              title={validationError}
              testID="inventory-editor-validation-error"
            />
          ) : null}

          {!stockFirst ? (
            <>
              <TextField
                label={m.inventoryProductName}
                value={values.name}
                editable={editable}
                onChangeText={(next) => updateField('name', next)}
                placeholder={m.inventoryProductName}
                testID="inventory-editor-name"
              />
              <Select<string>
                label={m.inventoryProductOwner}
                value={values.ownerId || null}
                options={ownerOptions}
                placeholder={m.inventoryProductOwner}
                closeLabel={m.commonClose}
                disabled={!editable}
                onChange={(next) => updateField('ownerId', next)}
                testID="inventory-editor-owner"
              />
              <Select<string>
                label={m.inventoryProductCategory}
                value={values.categoryId || null}
                options={categoryOptions}
                placeholder={m.inventoryProductCategory}
                closeLabel={m.commonClose}
                disabled={!editable}
                onChange={(next) => updateField('categoryId', next)}
                testID="inventory-editor-category"
              />
              <Select<string>
                label={m.inventoryProductManufacturer}
                value={values.manufacturerId}
                options={manufacturerOptions}
                placeholder={m.inventoryNoLinkedManufacturer}
                closeLabel={m.commonClose}
                disabled={!editable}
                onChange={(next) => updateField('manufacturerId', next)}
                testID="inventory-editor-manufacturer"
              />
              <Select<string>
                label={m.inventoryProductFinanceCategory}
                value={values.financeCategoryId}
                options={financeCategoryOptions}
                placeholder={m.inventoryNoLinkedFinanceCategory}
                closeLabel={m.commonClose}
                disabled={!editable}
                onChange={(next) => updateField('financeCategoryId', next)}
                testID="inventory-editor-finance-category"
              />
              <TextArea
                label={m.inventoryProductDescription}
                value={values.description}
                editable={editable}
                onChangeText={(next) => updateField('description', next)}
                placeholder={m.inventoryProductDescription}
                testID="inventory-editor-description"
              />
              <TextArea
                label={m.inventoryProductUsage}
                value={values.usage}
                editable={editable}
                onChangeText={(next) => updateField('usage', next)}
                placeholder={m.inventoryProductUsage}
                testID="inventory-editor-usage"
              />
            </>
          ) : null}

          {showStock ? (
            <InventoryStockRowsEditor
              locale={locale}
              rows={values.stockRows}
              warehouses={warehouses}
              units={units}
              allowFractional={stockFirst}
              editable={editable}
              onChangeRow={(key, patch) =>
                setValues((prev) => ({
                  ...prev,
                  stockRows: prev.stockRows.map((item) =>
                    item.key === key ? { ...item, ...patch } : item
                  ),
                }))
              }
              onRemoveRow={(key) =>
                setValues((prev) => ({
                  ...prev,
                  stockRows: prev.stockRows.filter((item) => item.key !== key),
                }))
              }
              onAddRow={() => {
                const key = `stock-${nextRowKeyRef.current}`;
                nextRowKeyRef.current += 1;
                setValues((prev) => ({
                  ...prev,
                  stockRows: [
                    ...prev.stockRows,
                    {
                      key,
                      warehouseId: warehouses[0]?.id ?? '',
                      unitId: units[0]?.id ?? '',
                      amount: '0',
                      minAmount: '0',
                      price: '',
                    },
                  ],
                }));
              }}
            />
          ) : null}

          {editable ? (
            <Button
              label={m.inventorySaveProduct}
              loading={isLocked}
              disabled={isLocked}
              onPress={handleSave}
              fullWidth
              testID="inventory-editor-save"
            />
          ) : null}
        </ScrollView>
      </ScreenStateGate>
    </Screen>
  );
}
