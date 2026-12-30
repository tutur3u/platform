import React from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages } from '../../l10n';
import {
  Banner,
  EmptyState,
  ErrorState,
  Section,
  SkeletonRows,
  Text,
  useTheme,
} from '../../ui';
import type {
  CmsCollectionProgressBarProps,
  CmsCollectionProgressListProps,
} from './partsTypes';

export function computeCmsProgressPercent(
  publishedEntries: number,
  totalEntries: number
): number {
  if (!Number.isFinite(totalEntries) || totalEntries <= 0) return 0;
  if (!Number.isFinite(publishedEntries) || publishedEntries <= 0) return 0;
  return Math.round(
    Math.min(1, Math.max(0, publishedEntries / totalEntries)) * 100
  );
}

/**
 * Single collection progress row with an accessible horizontal meter,
 * matching Flutter `_CollectionProgress` (`cms_page_widgets.dart:181-230`).
 */
export function CmsCollectionProgressBar({
  collection,
  locale = 'en',
  divider = false,
  testID,
}: CmsCollectionProgressBarProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const percent = computeCmsProgressPercent(
    collection.publishedEntries,
    collection.totalEntries
  );
  const progressText = formatMessage(
    m.cmsPublishedOfTotal,
    {
      published: collection.publishedEntries,
      total: collection.totalEntries,
    },
    locale
  );
  const hue = collection.enabled ? theme.hues.green : theme.hues.gray;

  return (
    <View
      testID={testID ?? `cms-progress-bar-${collection.id}`}
      style={[
        styles.row,
        {
          paddingHorizontal: theme.space['4'],
          paddingVertical: theme.space['3'],
          gap: theme.space['2'],
          borderBottomWidth: divider ? StyleSheet.hairlineWidth : 0,
          borderBottomColor: theme.colors.border,
        },
      ]}
    >
      <View style={[styles.headerRow, { gap: theme.space['2'] }]}>
        <Text variant="ui-sm" numberOfLines={1} style={styles.title}>
          {collection.title}
        </Text>
        <Text variant="small" tone="muted">
          {progressText}
        </Text>
      </View>

      <View
        testID={`cms-progress-meter-${collection.id}`}
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel={`${collection.title}: ${progressText}`}
        accessibilityValue={{ min: 0, max: 100, now: percent }}
        style={[
          styles.track,
          {
            backgroundColor: hue.calm,
            borderRadius: theme.radius.full,
          },
        ]}
      >
        <View
          testID={`cms-progress-fill-${collection.id}`}
          style={[
            styles.fill,
            {
              width: `${percent}%`,
              backgroundColor: hue.ink,
              borderRadius: theme.radius.full,
            },
          ]}
        />
      </View>
    </View>
  );
}

/**
 * Publishing progress panel listing up to 6 collections with meter bars,
 * matching Flutter `cms_overview.dart:81-96`.
 */
export function CmsCollectionProgressList({
  scopeKey: _scopeKey,
  status = 'ready',
  offline = false,
  errorDescription,
  locale = 'en',
  collections,
  onRetry,
}: CmsCollectionProgressListProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  if (status === 'loading') {
    return (
      <Section title={m.cmsCollectionsProgress} grouped>
        <View style={{ padding: theme.space['3'] }}>
          <SkeletonRows count={3} loadingLabel={m.commonLoading} />
        </View>
      </Section>
    );
  }

  if (status === 'no-permission') {
    return (
      <EmptyState
        testID="cms-progress-no-permission"
        icon="lock-closed-outline"
        tone="gray"
        title={m.cmsNoAccess}
        description={m.screenNoPermissionDescription}
      />
    );
  }

  if (status === 'error' && (!offline || collections.length === 0)) {
    if (offline) {
      return (
        <EmptyState
          testID="cms-progress-offline"
          icon="cloud-offline-outline"
          tone="orange"
          title={m.screenOfflineTitle}
          description={m.screenOfflineDescription}
          actionLabel={onRetry ? m.commonRetry : undefined}
          onAction={onRetry}
        />
      );
    }
    return (
      <ErrorState
        testID="cms-progress-error"
        title={m.cmsLoadFailed}
        description={errorDescription ?? m.cmsRefreshFailed}
        retryLabel={onRetry ? m.commonRetry : undefined}
        onRetry={onRetry}
      />
    );
  }

  if (status === 'empty' || collections.length === 0) {
    if (offline) {
      return (
        <EmptyState
          testID="cms-progress-offline"
          icon="cloud-offline-outline"
          tone="orange"
          title={m.screenOfflineTitle}
          description={m.screenOfflineDescription}
          actionLabel={onRetry ? m.commonRetry : undefined}
          onAction={onRetry}
        />
      );
    }
    return (
      <Section title={m.cmsCollectionsProgress} grouped>
        <EmptyState
          testID="cms-progress-empty"
          icon="folder-outline"
          tone="gray"
          title={m.cmsNoCollections}
          description={m.cmsNoCollectionsMessage}
        />
      </Section>
    );
  }

  const visibleCollections = collections.slice(0, 6);

  return (
    <View style={{ gap: theme.space['2'] }}>
      {offline ? (
        <Banner
          testID="cms-progress-offline-banner"
          tone="offline"
          title={m.screenOfflineTitle}
          description={m.screenOfflineDescription}
        />
      ) : null}

      <Section title={m.cmsCollectionsProgress} grouped>
        {visibleCollections.map((collection, idx) => (
          <CmsCollectionProgressBar
            key={collection.id}
            collection={collection}
            locale={locale}
            divider={idx < visibleCollections.length - 1}
          />
        ))}
      </Section>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    width: '100%',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: {
    flex: 1,
  },
  track: {
    width: '100%',
    height: 8,
    overflow: 'hidden',
  },
  fill: {
    height: '100%',
  },
});
