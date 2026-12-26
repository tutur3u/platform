import React, { useCallback, useEffect, useState } from 'react';
import {
  FlatList,
  RefreshControl,
  StyleSheet,
  View,
  type ListRenderItemInfo,
} from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Banner,
  Button,
  Card,
  Dialog,
  EmptyState,
  IconButton,
  Screen,
  ScreenStateGate,
  Section,
  Text,
  useTheme,
  type ScreenStatus,
  useScopedSubmitLock,
} from '../../ui';
import { formatInventoryNumber } from '../inventory/formatters';
import { formatListingPrice } from './listingPrice';
import {
  buildStorefrontPreviewUrl,
  labelForStorefrontStatus,
  labelForStorefrontVisibility,
  type Storefront,
  type StorefrontListing,
} from './types';

export interface StorefrontDetailScreenProps {
  /** Required account and workspace scope key; closes dialogs and ignores late answers on change. */
  scopeKey: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  storefront: Storefront | null;
  listings: readonly StorefrontListing[];
  hasStockedProducts: boolean;
  canManage?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
  onPreview?: (url: string) => void;
  onEditStorefront?: (storefront: Storefront) => void;
  onDeleteStorefront?: (storefront: Storefront) => void | Promise<void>;
  onCreateListing?: () => void;
  onEditListing?: (listing: StorefrontListing) => void;
  onDeleteListing?: (listing: StorefrontListing) => void | Promise<void>;
  onDeleteError?: (error: unknown) => void;
  onRetry?: () => void;
  onBack?: () => void;
}

interface ListingRowProps {
  listing: StorefrontListing;
  priceText: string;
  statusLabel: string;
  canManage: boolean;
  editLabel: string;
  deleteLabel: string;
  onEdit?: (listing: StorefrontListing) => void;
  onDelete?: (listing: StorefrontListing) => void;
}

const ListingRow = React.memo(function ListingRow({
  listing,
  priceText,
  statusLabel,
  canManage,
  editLabel,
  deleteLabel,
  onEdit,
  onDelete,
}: ListingRowProps) {
  const theme = useTheme();
  return (
    <Card
      testID={`storefront-listing-${listing.id}`}
      style={{ marginBottom: theme.space['2'] }}
    >
      <View style={[styles.rowBetween, { gap: theme.space['2'] }]}>
        <View style={[styles.flex, { gap: theme.space['1'] }]}>
          <Text variant="ui" numberOfLines={1}>
            {listing.title}
          </Text>
          <Text variant="body-sm" tone="muted">
            {`${priceText} · ${statusLabel}`}
          </Text>
        </View>
        {canManage && onEdit ? (
          <IconButton
            icon="create-outline"
            accessibilityLabel={`${editLabel} ${listing.title}`}
            onPress={() => onEdit(listing)}
            testID={`storefront-listing-edit-${listing.id}`}
          />
        ) : null}
        {canManage && onDelete ? (
          <IconButton
            icon="trash-outline"
            variant="destructive"
            accessibilityLabel={`${deleteLabel} ${listing.title}`}
            onPress={() => onDelete(listing)}
            testID={`storefront-listing-delete-${listing.id}`}
          />
        ) : null}
      </View>
    </Card>
  );
});

export function StorefrontDetailScreen({
  scopeKey,
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  storefront,
  listings,
  hasStockedProducts,
  canManage = false,
  refreshing = false,
  onRefresh,
  onPreview,
  onEditStorefront,
  onDeleteStorefront,
  onCreateListing,
  onEditListing,
  onDeleteListing,
  onDeleteError,
  onRetry,
  onBack,
}: StorefrontDetailScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const isNoPermission = status === 'no-permission';
  const [confirmDeleteStore, setConfirmDeleteStore] = useState(false);
  const [deletingListing, setDeletingListing] =
    useState<StorefrontListing | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const lockScope = `${scopeKey}::${storefront?.id ?? 'none'}::${isNoPermission ? 'denied' : 'ok'}`;

  useEffect(() => {
    setConfirmDeleteStore(false);
    setDeletingListing(null);
    setDeleteError(null);
  }, [lockScope]);

  const handleDeleteError = (error: unknown) => {
    setDeleteError(
      error instanceof Error && error.message.trim().length > 0
        ? error.message
        : m.commonSomethingWentWrong
    );
    onDeleteError?.(error);
  };

  const { isLocked: isDeletingStore, run: runDeleteStore } =
    useScopedSubmitLock({
      scopeToken: lockScope,
      onError: handleDeleteError,
    });
  const { isLocked: isDeletingListing, run: runDeleteListing } =
    useScopedSubmitLock({
      scopeToken: lockScope,
      onError: handleDeleteError,
    });

  const effectiveStatus: ScreenStatus =
    status === 'ready' && !storefront ? 'empty' : status;

  const currency = storefront?.currency ?? 'USD';

  const renderListing = useCallback(
    ({ item }: ListRenderItemInfo<StorefrontListing>) => (
      <ListingRow
        listing={item}
        priceText={formatListingPrice(item.price, currency, locale)}
        statusLabel={labelForStorefrontStatus(m, item.status)}
        canManage={canManage}
        editLabel={m.storefrontListingEdit}
        deleteLabel={m.storefrontListingDelete}
        onEdit={item.listingType === 'bundle' ? undefined : onEditListing}
        onDelete={
          onDeleteListing
            ? (target) => {
                setDeleteError(null);
                setDeletingListing(target);
              }
            : undefined
        }
      />
    ),
    [canManage, currency, locale, m, onDeleteListing, onEditListing]
  );

  const header = storefront ? (
    <View style={{ gap: theme.space['3'], marginBottom: theme.space['4'] }}>
      <Card>
        <View style={{ gap: theme.space['2'] }}>
          <Text variant="heading">{storefront.name}</Text>
          <Text variant="body-sm" tone="muted">
            {storefront.description?.trim() ||
              `storefront.tuturuuu.com/${storefront.slug}`}
          </Text>
          <View style={[styles.badges, { gap: theme.space['1.5'] }]}>
            <Badge
              label={labelForStorefrontStatus(m, storefront.status)}
              tone="blue"
              calm
            />
            <Badge
              label={labelForStorefrontVisibility(m, storefront.visibility)}
              tone="neutral"
              calm
            />
            <Badge
              label={`${m.storefrontListings}: ${formatInventoryNumber(storefront.listingsCount, locale)}`}
              tone="neutral"
              calm
            />
          </View>
          <View style={[styles.actionsRow, { gap: theme.space['2'] }]}>
            {onPreview ? (
              <Button
                label={m.storefrontPreview}
                variant="outline"
                size="sm"
                onPress={() =>
                  onPreview(buildStorefrontPreviewUrl(storefront.slug))
                }
                testID="storefront-preview-button"
              />
            ) : null}
            {canManage && onEditStorefront ? (
              <Button
                label={m.storefrontEdit}
                variant="secondary"
                size="sm"
                onPress={() => onEditStorefront(storefront)}
                testID="storefront-edit-button"
              />
            ) : null}
            {canManage && onDeleteStorefront ? (
              <Button
                label={m.storefrontDelete}
                variant="destructive"
                size="sm"
                onPress={() => {
                  setDeleteError(null);
                  setConfirmDeleteStore(true);
                }}
                testID="storefront-delete-button"
              />
            ) : null}
          </View>
        </View>
      </Card>

      <Section
        title={m.storefrontListings}
        grouped={false}
        trailing={
          canManage && onCreateListing ? (
            <Button
              label={m.storefrontListingCreate}
              size="sm"
              disabled={!hasStockedProducts}
              onPress={onCreateListing}
              testID="storefront-listing-create"
            />
          ) : null
        }
      >
        {canManage && !hasStockedProducts ? (
          <Banner
            tone="info"
            title={m.storefrontProductsRequired}
            testID="storefront-products-required"
          />
        ) : null}
        {canManage && listings.some((item) => item.listingType === 'bundle') ? (
          <Text
            variant="body-sm"
            tone="muted"
            testID="storefront-bundles-edited-on-website"
          >
            {m.storefrontBundlesEditedOnWebsite}
          </Text>
        ) : null}
      </Section>
    </View>
  ) : null;

  return (
    <Screen
      title={
        isNoPermission
          ? m.storefrontTitle
          : (storefront?.name ?? m.storefrontTitle)
      }
      onBack={onBack}
      backLabel={m.navBack}
    >
      <ScreenStateGate
        status={effectiveStatus}
        offline={offline}
        hasSavedContent={!isNoPermission && storefront !== null}
        errorBanner={isNoPermission ? null : (deleteError ?? errorBanner)}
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
        <FlatList
          key={scopeKey}
          data={listings}
          keyExtractor={(item) => item.id}
          renderItem={renderListing}
          refreshControl={
            onRefresh ? (
              <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
            ) : undefined
          }
          ListHeaderComponent={header}
          ListEmptyComponent={
            <EmptyState
              icon="pricetag-outline"
              title={m.storefrontListingsEmptyTitle}
              description={m.storefrontListingsEmptyBody}
            />
          }
          contentContainerStyle={{
            padding: theme.mobile.gutter,
            paddingBottom: theme.space['8'],
          }}
        />
      </ScreenStateGate>

      <Dialog
        visible={
          !isNoPermission &&
          confirmDeleteStore &&
          storefront !== null &&
          canManage
        }
        title={m.storefrontDelete}
        description={m.storefrontDeleteConfirm}
        confirmLabel={m.commonDelete}
        cancelLabel={m.commonCancel}
        destructive
        confirmLoading={isDeletingStore}
        onCancel={() => {
          if (!isDeletingStore) setConfirmDeleteStore(false);
        }}
        onConfirm={() => {
          if (!storefront || !onDeleteStorefront) return;
          const target = storefront;
          setDeleteError(null);
          runDeleteStore(async (isCurrent) => {
            await onDeleteStorefront(target);
            if (!isCurrent()) return;
            setConfirmDeleteStore(false);
          });
        }}
        testID="storefront-delete-dialog"
      >
        {deleteError ? (
          <Banner
            tone="error"
            title={deleteError}
            testID="storefront-delete-error"
          />
        ) : null}
      </Dialog>

      <Dialog
        visible={!isNoPermission && deletingListing !== null && canManage}
        title={m.storefrontListingDelete}
        description={m.storefrontListingDeleteConfirm}
        confirmLabel={m.commonDelete}
        cancelLabel={m.commonCancel}
        destructive
        confirmLoading={isDeletingListing}
        onCancel={() => {
          if (!isDeletingListing) setDeletingListing(null);
        }}
        onConfirm={() => {
          const target = deletingListing;
          if (!target || !onDeleteListing) return;
          setDeleteError(null);
          runDeleteListing(async (isCurrent) => {
            await onDeleteListing(target);
            if (!isCurrent()) return;
            setDeletingListing(null);
          });
        }}
        testID="storefront-listing-delete-dialog"
      >
        {deleteError ? (
          <Banner
            tone="error"
            title={deleteError}
            testID="storefront-listing-delete-error"
          />
        ) : null}
      </Dialog>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  badges: { flexDirection: 'row', flexWrap: 'wrap' },
  actionsRow: { flexDirection: 'row', flexWrap: 'wrap' },
});
