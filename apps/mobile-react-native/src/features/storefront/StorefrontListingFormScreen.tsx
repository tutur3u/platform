import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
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
  formatInventoryNumber,
  parseLocalizedDecimal,
} from '../inventory/formatters';
import type {
  StorefrontListing,
  StorefrontListingDraft,
  StorefrontProductOption,
  StorefrontStatus,
} from './types';
import {
  listingPriceInputText,
  readListingPrice,
  stockPriceInputText,
} from './listingPrice';

export interface StorefrontListingFormScreenProps {
  /** Required account and workspace scope key; changing it resets all form state, sheets, and pending saves. */
  scopeKey: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  currency: string;
  canManage?: boolean;
  products: readonly StorefrontProductOption[];
  initialListing?: StorefrontListing | null;
  saving?: boolean;
  onSave: (draft: StorefrontListingDraft) => void | Promise<void>;
  onSaveError?: (error: unknown) => void;
  onRetry?: () => void;
  onBack?: () => void;
}

interface ListingDraftState {
  productId: string;
  selectedStockKey: string;
  title: string;
  description: string;
  price: string;
  compareAtPrice: string;
  listingStatus: StorefrontStatus;
  maxPerOrder: string;
}

const KNOWN_LISTING_KEYS = new Set([
  'id',
  'listingType',
  'productId',
  'unitId',
  'warehouseId',
  'title',
  'description',
  'price',
  'compareAtPrice',
  'status',
  'maxPerOrder',
  'pendingSync',
]);

function extractHiddenListingFields(
  listing?: StorefrontListing | null
): Record<string, unknown> {
  if (!listing) return {};
  const extra: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(listing)) {
    if (!KNOWN_LISTING_KEYS.has(key) && value !== undefined) {
      extra[key] = value;
    }
  }
  return extra;
}

function stockKey(warehouseId: string, unitId: string): string {
  return `${warehouseId}::${unitId}`;
}

function buildSourceListing(
  listing?: StorefrontListing | null,
  locale: Locale = 'en',
  currency = 'USD'
): ListingDraftState {
  return {
    productId: listing?.productId ?? '',
    selectedStockKey: listing
      ? stockKey(listing.warehouseId, listing.unitId)
      : '',
    title: listing?.title ?? '',
    description: listing?.description ?? '',
    price: listing
      ? listingPriceInputText(listing.price, currency, locale)
      : '',
    compareAtPrice:
      listing?.compareAtPrice != null
        ? listingPriceInputText(listing.compareAtPrice, currency, locale)
        : '',
    listingStatus: listing?.status ?? 'draft',
    maxPerOrder: String(listing?.maxPerOrder ?? 1),
  };
}

export function StorefrontListingFormScreen({
  scopeKey,
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  currency,
  canManage = true,
  products,
  initialListing,
  saving = false,
  onSave,
  onSaveError,
  onRetry,
  onBack,
}: StorefrontListingFormScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const isNoPermission = status === 'no-permission';

  const sourceDraft = useMemo(
    () => buildSourceListing(initialListing, locale, currency),
    [initialListing, locale]
  );
  const identity = `${scopeKey}::${initialListing?.id ?? 'new'}`;
  const lockScope = `${identity}::${isNoPermission ? 'denied' : 'ok'}`;

  const { values, setValues, updateField, reset } =
    useHydratedDraft<ListingDraftState>({
      source: sourceDraft,
      ready: status !== 'loading',
      identity,
    });

  const [validationError, setValidationError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const prevIdentityRef = useRef(identity);
  const prevNoPermissionRef = useRef(isNoPermission);

  useEffect(() => {
    const identityChanged = prevIdentityRef.current !== identity;
    const deniedChanged = prevNoPermissionRef.current !== isNoPermission;
    if (!identityChanged && !deniedChanged) return;
    prevIdentityRef.current = identity;
    prevNoPermissionRef.current = isNoPermission;
    setValidationError(null);
    setSubmitError(null);
    if (identityChanged) {
      reset(
        status === 'loading'
          ? buildSourceListing(null, locale, currency)
          : sourceDraft
      );
    }
  }, [currency, identity, isNoPermission, locale, reset, sourceDraft, status]);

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

  const selectedProduct = useMemo(
    () => products.find((p) => p.id === values.productId) ?? null,
    [values.productId, products]
  );

  const productOptions = useMemo<readonly SelectOption<string>[]>(
    () =>
      products.map((p) => ({
        value: p.id,
        label: p.name.trim() || m.inventoryProductUntitled,
      })),
    [m.inventoryProductUntitled, products]
  );

  const stockOptions = useMemo<readonly SelectOption<string>[]>(
    () =>
      (selectedProduct?.stockRows ?? []).map((row) => ({
        value: stockKey(row.warehouseId, row.unitId),
        label: [
          row.warehouseName,
          row.unitName,
          row.amount !== null
            ? formatInventoryNumber(Math.round(row.amount), locale)
            : null,
        ]
          .filter(Boolean)
          .join(' · '),
      })),
    [locale, selectedProduct]
  );

  const statusOptions = useMemo<readonly SelectOption<StorefrontStatus>[]>(
    () => [
      { value: 'draft', label: m.storefrontStatusDraft },
      { value: 'published', label: m.storefrontStatusPublished },
      { value: 'paused', label: m.storefrontStatusPaused },
      { value: 'archived', label: m.storefrontStatusArchived },
    ],
    [
      m.storefrontStatusArchived,
      m.storefrontStatusDraft,
      m.storefrontStatusPaused,
      m.storefrontStatusPublished,
    ]
  );

  const handleSelectProduct = (nextProductId: string) => {
    const nextProduct = products.find((p) => p.id === nextProductId);
    const firstStock = nextProduct?.stockRows[0];
    setValues((prev) => ({
      ...prev,
      productId: nextProductId,
      selectedStockKey: firstStock
        ? stockKey(firstStock.warehouseId, firstStock.unitId)
        : '',
      title:
        prev.title.trim().length === 0 && nextProduct
          ? nextProduct.name
          : prev.title,
      price:
        prev.price.trim().length === 0 && firstStock
          ? stockPriceInputText(firstStock.price, currency, locale)
          : prev.price,
    }));
  };

  const handleSave = () => {
    if (!canManage || isNoPermission) return;
    setValidationError(null);
    setSubmitError(null);
    const stockRow = selectedProduct?.stockRows.find(
      (r) => stockKey(r.warehouseId, r.unitId) === values.selectedStockKey
    );
    const trimmedTitle = values.title.trim();
    const parsedPrice = readListingPrice(values.price, currency, locale);
    const parsedMax = parseLocalizedDecimal(values.maxPerOrder, locale);
    const compareTrim = values.compareAtPrice.trim();
    let parsedCompare: number | null = null;
    if (compareTrim.length > 0) {
      const compareVal = readListingPrice(compareTrim, currency, locale);
      if (compareVal === null) {
        setValidationError(m.storefrontListingValidationError);
        return;
      }
      parsedCompare = compareVal;
    }

    if (
      !selectedProduct ||
      !stockRow ||
      trimmedTitle.length === 0 ||
      parsedPrice === null ||
      parsedMax === null ||
      !Number.isInteger(parsedMax) ||
      parsedMax < 1
    ) {
      setValidationError(m.storefrontListingValidationError);
      return;
    }

    const hiddenFields = extractHiddenListingFields(initialListing);
    run(() =>
      onSave({
        ...hiddenFields,
        id: initialListing?.id,
        listingType: 'product',
        productId: selectedProduct.id,
        unitId: stockRow.unitId,
        warehouseId: stockRow.warehouseId,
        title: trimmedTitle,
        description:
          values.description.trim().length > 0
            ? values.description.trim()
            : null,
        price: parsedPrice,
        compareAtPrice: parsedCompare,
        status: values.listingStatus,
        maxPerOrder: parsedMax,
      })
    );
  };

  return (
    <Screen
      title={
        isNoPermission
          ? m.storefrontTitle
          : initialListing
            ? m.storefrontListingEdit
            : m.storefrontListingCreate
      }
      subtitle={isNoPermission ? undefined : m.storefrontListingEditorSubtitle}
      onBack={onBack}
      backLabel={m.navBack}
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={!isNoPermission && initialListing != null}
        errorBanner={isNoPermission ? null : (submitError ?? errorBanner)}
        emptyIcon="pricetag-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.storefrontListingsEmptyTitle,
          errorTitle: m.commonSomethingWentWrong,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <ScrollView
          key={identity}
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
              testID="listing-form-error"
            />
          ) : null}

          <Select<string>
            label={m.storefrontProduct}
            value={values.productId || null}
            options={productOptions}
            placeholder={m.storefrontProduct}
            closeLabel={m.commonClose}
            disabled={!canManage}
            onChange={handleSelectProduct}
            testID="listing-form-product"
          />

          <Select<string>
            label={m.storefrontStockRow}
            value={values.selectedStockKey || null}
            options={stockOptions}
            placeholder={m.storefrontStockRow}
            closeLabel={m.commonClose}
            disabled={!canManage}
            onChange={(next) => updateField('selectedStockKey', next)}
            testID="listing-form-stock"
          />

          <TextField
            label={m.storefrontListingTitle}
            value={values.title}
            editable={canManage}
            onChangeText={(next) => updateField('title', next)}
            placeholder={m.inputPlaceholderListingTitle}
            testID="listing-form-title"
          />

          <TextArea
            label={m.storefrontDescription}
            value={values.description}
            editable={canManage}
            onChangeText={(next) => updateField('description', next)}
            placeholder={m.inputPlaceholderStorefrontDescription}
            testID="listing-form-description"
          />

          <TextField
            label={m.storefrontPrice}
            value={values.price}
            editable={canManage}
            onChangeText={(next) => updateField('price', next)}
            placeholder={m.inputPlaceholderPrice}
            keyboardType="decimal-pad"
            testID="listing-form-price"
          />

          <TextField
            label={m.storefrontCompareAtPrice}
            value={values.compareAtPrice}
            editable={canManage}
            onChangeText={(next) => updateField('compareAtPrice', next)}
            placeholder={m.inputPlaceholderPrice}
            keyboardType="decimal-pad"
            testID="listing-form-compare-price"
          />

          <Select<StorefrontStatus>
            label={m.storefrontStatus}
            value={values.listingStatus}
            options={statusOptions}
            placeholder={m.storefrontStatus}
            closeLabel={m.commonClose}
            disabled={!canManage}
            onChange={(next) => updateField('listingStatus', next)}
            testID="listing-form-status"
          />

          <TextField
            label={m.storefrontMaxPerOrder}
            value={values.maxPerOrder}
            editable={canManage}
            onChangeText={(next) => updateField('maxPerOrder', next)}
            placeholder={m.inputPlaceholderQuantity}
            keyboardType="number-pad"
            testID="listing-form-max-per-order"
          />

          {canManage ? (
            <Button
              label={m.commonSave}
              loading={isLocked}
              disabled={isLocked}
              onPress={handleSave}
              fullWidth
              testID="listing-form-save"
            />
          ) : null}
        </ScrollView>
      </ScreenStateGate>
    </Screen>
  );
}
