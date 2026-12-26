import React, { useCallback, useMemo } from 'react';
import {
  FlatList,
  RefreshControl,
  StyleSheet,
  View,
  type ListRenderItemInfo,
} from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Card,
  EmptyState,
  IconButton,
  Screen,
  ScreenStateGate,
  SearchField,
  Tabs,
  Text,
  useTheme,
  type ScreenStatus,
  type TabItem,
} from '../../ui';
import { formatInventoryNumber } from '../inventory/formatters';
import {
  labelForStorefrontStatus,
  labelForStorefrontVisibility,
  type Storefront,
  type StorefrontStatusFilter,
} from './types';

export interface StorefrontListScreenProps {
  /** Required account and workspace scope key; resets scoped list state on change. */
  scopeKey: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  storefronts: readonly Storefront[];
  searchQuery: string;
  onSearchChange: (query: string) => void;
  statusFilter: StorefrontStatusFilter;
  onStatusFilterChange: (filter: StorefrontStatusFilter) => void;
  canManage?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
  onSelectStorefront: (storefront: Storefront) => void;
  onCreateStorefront?: () => void;
  onRetry?: () => void;
  onBack?: () => void;
}

interface StorefrontRowProps {
  storefront: Storefront;
  statusLabel: string;
  visibilityLabel: string;
  listingsLabel: string;
  onPress: (storefront: Storefront) => void;
}

const StorefrontRow = React.memo(function StorefrontRow({
  storefront,
  statusLabel,
  visibilityLabel,
  listingsLabel,
  onPress,
}: StorefrontRowProps) {
  const theme = useTheme();
  return (
    <Card
      testID={`storefront-row-${storefront.id}`}
      onPress={() => onPress(storefront)}
      accessibilityLabel={storefront.name}
      style={{ marginBottom: theme.space['2'] }}
    >
      <View style={{ gap: theme.space['1.5'] }}>
        <Text variant="ui" numberOfLines={1}>
          {storefront.name}
        </Text>
        <Text variant="body-sm" tone="muted" numberOfLines={1}>
          {`${storefront.slug} · ${storefront.currency}`}
        </Text>
        <View style={[styles.badges, { gap: theme.space['1.5'] }]}>
          <Badge
            label={statusLabel}
            tone={storefront.status === 'published' ? 'green' : 'neutral'}
            calm
          />
          <Badge label={visibilityLabel} tone="blue" calm />
          <Badge label={listingsLabel} tone="neutral" calm />
        </View>
      </View>
    </Card>
  );
});

export function StorefrontListScreen({
  scopeKey,
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  storefronts,
  searchQuery,
  onSearchChange,
  statusFilter,
  onStatusFilterChange,
  canManage = false,
  refreshing = false,
  onRefresh,
  onSelectStorefront,
  onCreateStorefront,
  onRetry,
  onBack,
}: StorefrontListScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const isNoPermission = status === 'no-permission';

  const filterTabs = useMemo<readonly TabItem<StorefrontStatusFilter>[]>(
    () => [
      { key: 'all', label: m.storefrontStatusAll },
      { key: 'published', label: m.storefrontStatusPublished },
      { key: 'draft', label: m.storefrontStatusDraft },
      { key: 'paused', label: m.storefrontStatusPaused },
      { key: 'archived', label: m.storefrontStatusArchived },
    ],
    [
      m.storefrontStatusAll,
      m.storefrontStatusArchived,
      m.storefrontStatusDraft,
      m.storefrontStatusPaused,
      m.storefrontStatusPublished,
    ]
  );

  const publishedCount = useMemo(
    () => storefronts.filter((s) => s.status === 'published').length,
    [storefronts]
  );
  const totalListings = useMemo(
    () => storefronts.reduce((sum, s) => sum + s.listingsCount, 0),
    [storefronts]
  );

  const visible = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return storefronts.filter((item) => {
      if (statusFilter !== 'all' && item.status !== statusFilter) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.slug.toLowerCase().includes(q)
      );
    });
  }, [searchQuery, statusFilter, storefronts]);

  const renderItem = useCallback(
    ({ item }: ListRenderItemInfo<Storefront>) => (
      <StorefrontRow
        storefront={item}
        statusLabel={labelForStorefrontStatus(m, item.status)}
        visibilityLabel={labelForStorefrontVisibility(m, item.visibility)}
        listingsLabel={formatMessage(
          m.storefrontListingCount,
          { count: item.listingsCount },
          locale
        )}
        onPress={onSelectStorefront}
      />
    ),
    [locale, m, onSelectStorefront]
  );

  return (
    <Screen
      title={m.storefrontTitle}
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        !isNoPermission && canManage && onCreateStorefront ? (
          <IconButton
            icon="add"
            variant="primary"
            accessibilityLabel={m.storefrontCreate}
            onPress={onCreateStorefront}
            testID="storefronts-create"
          />
        ) : null
      }
    >
      {!isNoPermission ? (
        <View
          style={{
            paddingHorizontal: theme.mobile.gutter,
            paddingTop: theme.space['3'],
            paddingBottom: theme.space['2'],
            gap: theme.space['2'],
          }}
        >
          <View style={[styles.metricsRow, { gap: theme.space['2'] }]}>
            <Card style={styles.metricCard}>
              <Text variant="heading">
                {formatInventoryNumber(storefronts.length, locale)}
              </Text>
              <Text variant="small" tone="muted">
                {m.storefrontStores}
              </Text>
            </Card>
            <Card style={styles.metricCard}>
              <Text variant="heading" tone="green">
                {formatInventoryNumber(publishedCount, locale)}
              </Text>
              <Text variant="small" tone="muted">
                {m.storefrontPublished}
              </Text>
            </Card>
            <Card style={styles.metricCard}>
              <Text variant="heading">
                {formatInventoryNumber(totalListings, locale)}
              </Text>
              <Text variant="small" tone="muted">
                {m.storefrontListings}
              </Text>
            </Card>
          </View>
          <SearchField
            value={searchQuery}
            onChangeText={onSearchChange}
            placeholder={m.inputPlaceholderStorefrontSearch}
            clearLabel={m.commonClearSearch}
            testID="storefronts-search"
          />
          <Tabs<StorefrontStatusFilter>
            items={filterTabs}
            value={statusFilter}
            onChange={onStatusFilterChange}
            scrollable
            testID="storefronts-status-tabs"
          />
        </View>
      ) : null}

      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={!isNoPermission && storefronts.length > 0}
        errorBanner={isNoPermission ? null : errorBanner}
        emptyIcon="storefront-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.storefrontEmptyTitle,
          emptyDescription: m.storefrontEmptyBody,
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
          data={visible}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          refreshControl={
            onRefresh ? (
              <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
            ) : undefined
          }
          ListEmptyComponent={
            <EmptyState
              icon="storefront-outline"
              title={m.storefrontEmptyTitle}
              description={m.storefrontEmptyBody}
              actionLabel={
                canManage && onCreateStorefront ? m.storefrontCreate : undefined
              }
              onAction={onCreateStorefront}
            />
          }
          contentContainerStyle={{
            paddingHorizontal: theme.mobile.gutter,
            paddingBottom: theme.space['8'],
          }}
        />
      </ScreenStateGate>
    </Screen>
  );
}

const styles = StyleSheet.create({
  metricsRow: { flexDirection: 'row' },
  metricCard: { flex: 1 },
  badges: { flexDirection: 'row', flexWrap: 'wrap' },
});
