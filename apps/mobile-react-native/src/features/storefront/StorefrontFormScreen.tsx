import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  Card,
  Screen,
  ScreenStateGate,
  Select,
  Switch,
  TextArea,
  TextField,
  useHydratedDraft,
  useTheme,
  type ScreenStatus,
  type SelectOption,
  useScopedSubmitLock,
} from '../../ui';
import {
  slugifyStorefrontName,
  type Storefront,
  type StorefrontCornerStyle,
  type StorefrontDraft,
  type StorefrontLayoutStyle,
  type StorefrontStatus,
  type StorefrontSurfaceStyle,
  type StorefrontThemePreset,
  type StorefrontVisibility,
} from './types';

export interface StorefrontFormScreenProps {
  /** Required account and workspace scope key; changing it resets all form state, sheets, and pending saves. */
  scopeKey: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  canManage?: boolean;
  initialStorefront?: Storefront | null;
  saving?: boolean;
  onSave: (draft: StorefrontDraft) => void | Promise<void>;
  onSaveError?: (error: unknown) => void;
  onRetry?: () => void;
  onBack?: () => void;
}

interface StorefrontDraftState {
  name: string;
  slug: string;
  slugEdited: boolean;
  description: string;
  currency: string;
  storeStatus: StorefrontStatus;
  visibility: StorefrontVisibility;
  themePreset: StorefrontThemePreset;
  layoutStyle: StorefrontLayoutStyle;
  surfaceStyle: StorefrontSurfaceStyle;
  cornerStyle: StorefrontCornerStyle;
  showInventoryBadges: boolean;
  analyticsEnabled: boolean;
}

const KNOWN_STOREFRONT_KEYS = new Set([
  'id',
  'name',
  'slug',
  'description',
  'currency',
  'status',
  'visibility',
  'checkoutMode',
  'accentColor',
  'themePreset',
  'layoutStyle',
  'surfaceStyle',
  'cornerStyle',
  'showInventoryBadges',
  'analyticsEnabled',
  'listingsCount',
  'pendingSync',
]);

function extractHiddenStorefrontFields(
  storefront?: Storefront | null
): Record<string, unknown> {
  if (!storefront) return {};
  const extra: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(storefront)) {
    if (!KNOWN_STOREFRONT_KEYS.has(key) && value !== undefined) {
      extra[key] = value;
    }
  }
  return extra;
}

function buildSourceStorefront(
  storefront?: Storefront | null
): StorefrontDraftState {
  return {
    name: storefront?.name ?? '',
    slug: storefront?.slug ?? '',
    slugEdited: Boolean(storefront),
    description: storefront?.description ?? '',
    currency: storefront?.currency ?? 'USD',
    storeStatus: storefront?.status ?? 'draft',
    visibility: storefront?.visibility ?? 'private',
    themePreset: storefront?.themePreset ?? 'minimal',
    layoutStyle: storefront?.layoutStyle ?? 'grid',
    surfaceStyle: storefront?.surfaceStyle ?? 'solid',
    cornerStyle: storefront?.cornerStyle ?? 'rounded',
    showInventoryBadges: storefront?.showInventoryBadges ?? true,
    analyticsEnabled: storefront?.analyticsEnabled ?? true,
  };
}

export function StorefrontFormScreen({
  scopeKey,
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  canManage = true,
  initialStorefront,
  saving = false,
  onSave,
  onSaveError,
  onRetry,
  onBack,
}: StorefrontFormScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const isNoPermission = status === 'no-permission';

  const sourceDraft = useMemo(
    () => buildSourceStorefront(initialStorefront),
    [initialStorefront]
  );
  const identity = `${scopeKey}::${initialStorefront?.id ?? 'new'}`;
  const lockScope = `${identity}::${isNoPermission ? 'denied' : 'ok'}`;

  const { values, setValues, updateField, reset } =
    useHydratedDraft<StorefrontDraftState>({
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
      reset(status === 'loading' ? buildSourceStorefront(null) : sourceDraft);
    }
  }, [identity, isNoPermission, reset, sourceDraft, status]);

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

  const visibilityOptions = useMemo<
    readonly SelectOption<StorefrontVisibility>[]
  >(
    () => [
      { value: 'private', label: m.storefrontVisibilityPrivate },
      { value: 'public', label: m.storefrontVisibilityPublic },
    ],
    [m.storefrontVisibilityPrivate, m.storefrontVisibilityPublic]
  );

  const themeOptions: readonly SelectOption<StorefrontThemePreset>[] = [
    { value: 'minimal', label: 'minimal' },
    { value: 'editorial', label: 'editorial' },
    { value: 'boutique', label: 'boutique' },
    { value: 'catalog', label: 'catalog' },
  ];
  const layoutOptions: readonly SelectOption<StorefrontLayoutStyle>[] = [
    { value: 'grid', label: 'grid' },
    { value: 'list', label: 'list' },
    { value: 'feature', label: 'feature' },
  ];
  const surfaceOptions: readonly SelectOption<StorefrontSurfaceStyle>[] = [
    { value: 'solid', label: 'solid' },
    { value: 'soft', label: 'soft' },
    { value: 'glass', label: 'glass' },
  ];
  const cornerOptions: readonly SelectOption<StorefrontCornerStyle>[] = [
    { value: 'compact', label: 'compact' },
    { value: 'rounded', label: 'rounded' },
    { value: 'soft', label: 'soft' },
  ];

  const handleSave = () => {
    if (!canManage || isNoPermission) return;
    setValidationError(null);
    setSubmitError(null);
    const trimmedName = values.name.trim();
    const trimmedSlug = values.slug.trim();
    const normalizedCurrency = values.currency.trim().toUpperCase();
    if (
      trimmedName.length === 0 ||
      trimmedSlug.length < 2 ||
      normalizedCurrency.length !== 3
    ) {
      setValidationError(m.storefrontValidationError);
      return;
    }

    const hiddenFields = extractHiddenStorefrontFields(initialStorefront);
    const draft: StorefrontDraft = {
      ...hiddenFields,
      id: initialStorefront?.id,
      name: trimmedName,
      slug: trimmedSlug,
      description:
        values.description.trim().length > 0 ? values.description.trim() : null,
      currency: normalizedCurrency,
      status: values.storeStatus,
      visibility: values.visibility,
      checkoutMode: initialStorefront?.checkoutMode ?? 'disabled',
      ...(initialStorefront?.accentColor !== undefined
        ? { accentColor: initialStorefront.accentColor }
        : {}),
      themePreset: values.themePreset,
      layoutStyle: values.layoutStyle,
      surfaceStyle: values.surfaceStyle,
      cornerStyle: values.cornerStyle,
      showInventoryBadges: values.showInventoryBadges,
      analyticsEnabled: values.analyticsEnabled,
    };

    run(() => onSave(draft));
  };

  return (
    <Screen
      title={
        isNoPermission
          ? m.storefrontTitle
          : initialStorefront
            ? m.storefrontEdit
            : m.storefrontCreate
      }
      subtitle={isNoPermission ? undefined : m.storefrontEditorSubtitle}
      onBack={onBack}
      backLabel={m.navBack}
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={!isNoPermission && initialStorefront != null}
        errorBanner={isNoPermission ? null : (submitError ?? errorBanner)}
        emptyIcon="storefront-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.storefrontEmptyTitle,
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
              testID="storefront-form-error"
            />
          ) : null}

          <TextField
            label={m.storefrontName}
            value={values.name}
            editable={canManage}
            onChangeText={(next) =>
              setValues((prev) => ({
                ...prev,
                name: next,
                slug: prev.slugEdited ? prev.slug : slugifyStorefrontName(next),
              }))
            }
            placeholder={m.inputPlaceholderStorefrontName}
            testID="storefront-form-name"
          />

          <TextField
            label={m.storefrontSlug}
            value={values.slug}
            editable={canManage}
            onChangeText={(next) =>
              setValues((prev) => ({
                ...prev,
                slugEdited: true,
                slug: next,
              }))
            }
            placeholder={m.inputPlaceholderStorefrontSlug}
            autoCapitalize="none"
            autoCorrect={false}
            testID="storefront-form-slug"
          />

          <TextArea
            label={m.storefrontDescription}
            value={values.description}
            editable={canManage}
            onChangeText={(next) => updateField('description', next)}
            placeholder={m.inputPlaceholderStorefrontDescription}
            testID="storefront-form-description"
          />

          <TextField
            label={m.storefrontCurrency}
            value={values.currency}
            editable={canManage}
            onChangeText={(next) => updateField('currency', next)}
            placeholder={m.inputPlaceholderStorefrontCurrency}
            autoCapitalize="characters"
            maxLength={3}
            testID="storefront-form-currency"
          />

          <Select<StorefrontStatus>
            label={m.storefrontStatus}
            value={values.storeStatus}
            options={statusOptions}
            placeholder={m.storefrontStatus}
            closeLabel={m.commonClose}
            disabled={!canManage}
            onChange={(next) => updateField('storeStatus', next)}
            testID="storefront-form-status"
          />

          <Select<StorefrontVisibility>
            label={m.storefrontVisibility}
            value={values.visibility}
            options={visibilityOptions}
            placeholder={m.storefrontVisibility}
            closeLabel={m.commonClose}
            disabled={!canManage}
            onChange={(next) => updateField('visibility', next)}
            testID="storefront-form-visibility"
          />

          <Select<StorefrontThemePreset>
            label={m.storefrontTheme}
            value={values.themePreset}
            options={themeOptions}
            placeholder={m.storefrontTheme}
            closeLabel={m.commonClose}
            disabled={!canManage}
            onChange={(next) => updateField('themePreset', next)}
            testID="storefront-form-theme"
          />

          <Select<StorefrontLayoutStyle>
            label={m.storefrontLayout}
            value={values.layoutStyle}
            options={layoutOptions}
            placeholder={m.storefrontLayout}
            closeLabel={m.commonClose}
            disabled={!canManage}
            onChange={(next) => updateField('layoutStyle', next)}
            testID="storefront-form-layout"
          />

          <Select<StorefrontSurfaceStyle>
            label={m.storefrontSurface}
            value={values.surfaceStyle}
            options={surfaceOptions}
            placeholder={m.storefrontSurface}
            closeLabel={m.commonClose}
            disabled={!canManage}
            onChange={(next) => updateField('surfaceStyle', next)}
            testID="storefront-form-surface"
          />

          <Select<StorefrontCornerStyle>
            label={m.storefrontCorners}
            value={values.cornerStyle}
            options={cornerOptions}
            placeholder={m.storefrontCorners}
            closeLabel={m.commonClose}
            disabled={!canManage}
            onChange={(next) => updateField('cornerStyle', next)}
            testID="storefront-form-corners"
          />

          <Card>
            <View style={{ gap: theme.space['3'] }}>
              <Switch
                label={m.storefrontInventoryBadges}
                value={values.showInventoryBadges}
                disabled={!canManage}
                onValueChange={(next) =>
                  updateField('showInventoryBadges', next)
                }
                testID="storefront-form-inventory-badges"
              />
              <Switch
                label={m.storefrontAnalytics}
                value={values.analyticsEnabled}
                disabled={!canManage}
                onValueChange={(next) => updateField('analyticsEnabled', next)}
                testID="storefront-form-analytics"
              />
            </View>
          </Card>

          {canManage ? (
            <Button
              label={m.commonSave}
              loading={isLocked}
              disabled={isLocked}
              onPress={handleSave}
              fullWidth
              testID="storefront-form-save"
            />
          ) : null}
        </ScrollView>
      </ScreenStateGate>
    </Screen>
  );
}
