import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  formatMessage,
  getMessages,
  type Locale,
  type Messages,
} from '../../l10n';
import { parseTimestamp } from '../../logic/shared/timestamp';
import {
  Badge,
  Text,
  useTheme,
  type IconName,
  type SorbetHueName,
} from '../../ui';
import type { CmsEntryStatus } from './types';
import type {
  CmsAttentionRichRowProps,
  CmsCollectionRichRowProps,
  CmsEntryRichRowProps,
  CmsMetaIconItem,
  CmsQueueKind,
  CmsStatusPresentation,
} from './partsTypes';

export function cmsStatusPresentation(
  status: CmsEntryStatus,
  m: Messages
): CmsStatusPresentation {
  switch (status) {
    case 'published':
      return {
        label: m.cmsStatusPublished,
        icon: 'checkmark-circle-outline',
        hue: 'green',
        badgeTone: 'green',
      };
    case 'scheduled':
      return {
        label: m.cmsStatusScheduled,
        icon: 'calendar-outline',
        hue: 'blue',
        badgeTone: 'blue',
      };
    case 'archived':
      return {
        label: m.cmsStatusArchived,
        icon: 'archive-outline',
        hue: 'gray',
        badgeTone: 'neutral',
      };
    default:
      return {
        label: m.cmsStatusDraft,
        icon: 'create-outline',
        hue: 'orange',
        badgeTone: 'orange',
      };
  }
}

export function cmsQueuePresentation(kind: CmsQueueKind): {
  readonly icon: IconName;
  readonly hue: SorbetHueName;
} {
  switch (kind) {
    case 'attention':
      return { icon: 'image-outline', hue: 'orange' };
    case 'scheduled':
      return { icon: 'calendar-outline', hue: 'blue' };
    case 'archived':
      return { icon: 'archive-outline', hue: 'gray' };
  }
}

/**
 * Formats an ISO/timestamptz scheduled time string using `parseTimestamp`
 * (matching Flutter `_CmsStatus.when` in `cms_page_widgets.dart:33-38`).
 */
export function formatCmsScheduledTime(
  iso: string | null | undefined,
  locale: Locale = 'en'
): string | null {
  const parsed = parseTimestamp(iso);
  if (parsed === null) return null;
  if (
    typeof Intl !== 'undefined' &&
    typeof Intl.DateTimeFormat === 'function'
  ) {
    try {
      return new Intl.DateTimeFormat(locale, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).format(parsed);
    } catch {
      // Deterministic fallback below when locale data is unavailable.
    }
  }
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${parsed.getUTCFullYear()}-${pad(parsed.getUTCMonth() + 1)}-${pad(parsed.getUTCDate())} ${pad(parsed.getUTCHours())}:${pad(parsed.getUTCMinutes())}`;
}

interface RichRowShellProps {
  testID?: string;
  icon: IconName;
  hue: SorbetHueName;
  title: string;
  subtitle?: string | null;
  meta: readonly CmsMetaIconItem[];
  trailing?: React.ReactNode;
  divider?: boolean;
  onPress?: () => void;
}

function RichRowShell({
  testID,
  icon,
  hue,
  title,
  subtitle,
  meta,
  trailing,
  divider = false,
  onPress,
}: RichRowShellProps) {
  const theme = useTheme();
  const swatch = theme.hues[hue];
  const accessibilityLabel = [
    title,
    subtitle,
    ...meta.map((item) => item.label),
  ]
    .filter((part): part is string => Boolean(part && part.trim().length > 0))
    .join(', ');

  const content = (
    <View
      style={[
        styles.row,
        {
          minHeight: Math.max(theme.mobile.listRowMinHeight, 44),
          paddingHorizontal: theme.space['4'],
          paddingVertical: theme.space['3'],
          gap: theme.space['3'],
          borderBottomWidth: divider ? StyleSheet.hairlineWidth : 0,
          borderBottomColor: theme.colors.border,
        },
      ]}
    >
      <View
        accessible={false}
        style={[
          styles.iconTile,
          {
            backgroundColor: swatch.calm,
            borderRadius: theme.radius.md,
          },
        ]}
      >
        <Ionicons
          name={icon}
          size={18}
          color={swatch.ink}
          accessible={false}
          importantForAccessibility="no"
        />
      </View>

      <View style={styles.body}>
        <Text variant="ui" numberOfLines={2}>
          {title}
        </Text>
        {subtitle && subtitle.trim().length > 0 ? (
          <Text variant="body-sm" tone="muted" numberOfLines={2}>
            {subtitle}
          </Text>
        ) : null}
        {meta.length > 0 ? (
          <View style={[styles.metaRow, { gap: theme.space['2'] }]}>
            {meta.map((item) => (
              <View
                key={item.key}
                testID={testID ? `${testID}-meta-${item.key}` : undefined}
                style={styles.metaItem}
              >
                <Ionicons
                  name={item.icon}
                  size={13}
                  color={theme.colors.mutedForeground}
                  accessible={false}
                  importantForAccessibility="no"
                />
                <Text variant="small" tone="muted" numberOfLines={1}>
                  {item.label}
                </Text>
              </View>
            ))}
          </View>
        ) : null}
      </View>

      {trailing ? (
        <View style={[styles.trailing, { gap: theme.space['1'] }]}>
          {trailing}
        </View>
      ) : null}

      {onPress ? (
        <Ionicons
          name="chevron-forward"
          size={18}
          color={theme.colors.mutedForeground}
          accessible={false}
          importantForAccessibility="no"
        />
      ) : null}
    </View>
  );

  if (!onPress) {
    return (
      <View testID={testID} accessible accessibilityLabel={accessibilityLabel}>
        {content}
      </View>
    );
  }

  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      style={({ pressed }) => ({
        backgroundColor: pressed ? theme.colors.hover : 'transparent',
      })}
    >
      {content}
    </Pressable>
  );
}

/**
 * Collection row with description and slug / type / entry-count metadata icons,
 * matching Flutter `_CollectionRow` (`cms_page_widgets.dart:102-145`).
 */
export function CmsCollectionRichRow({
  collection,
  locale = 'en',
  canManage = false,
  divider = false,
  onPress,
  testID,
}: CmsCollectionRichRowProps) {
  const m = getMessages(locale);

  const meta: CmsMetaIconItem[] = [
    { key: 'slug', icon: 'link-outline', label: collection.slug },
    { key: 'type', icon: 'pricetag-outline', label: collection.collectionType },
    {
      key: 'count',
      icon: 'document-text-outline',
      label: formatMessage(
        m.cmsEntryCount,
        { count: collection.entryCount },
        locale
      ),
    },
  ];

  const trailing =
    collection.syncPending || !collection.enabled ? (
      <>
        {collection.syncPending ? (
          <Badge label={m.offlineEditQueued} tone="orange" />
        ) : null}
        {!collection.enabled ? (
          <Badge label={m.cmsCollectionDisabled} tone="neutral" />
        ) : null}
      </>
    ) : undefined;

  return (
    <RichRowShell
      testID={testID ?? `cms-collection-rich-${collection.id}`}
      icon="library-outline"
      hue={collection.enabled ? 'blue' : 'gray'}
      title={collection.title}
      subtitle={collection.description}
      meta={meta}
      trailing={trailing}
      divider={divider}
      onPress={canManage && onPress ? () => onPress(collection) : undefined}
    />
  );
}

/**
 * Entry row with status icon tile, summary, collection / scheduled-time or slug
 * metadata icons, and status badge, matching Flutter `_EntryRow`
 * (`cms_page_widgets.dart:147-179`).
 */
export function CmsEntryRichRow({
  entry,
  collectionTitle,
  locale = 'en',
  canManage = false,
  divider = false,
  onPress,
  testID,
}: CmsEntryRichRowProps) {
  const m = getMessages(locale);
  const statusInfo = cmsStatusPresentation(entry.status, m);
  const resolvedCollectionTitle = collectionTitle ?? entry.collectionTitle;
  const scheduledLabel =
    entry.status === 'scheduled'
      ? formatCmsScheduledTime(entry.scheduledFor, locale)
      : null;

  const meta: CmsMetaIconItem[] = [];
  if (resolvedCollectionTitle && resolvedCollectionTitle.trim().length > 0) {
    meta.push({
      key: 'collection',
      icon: 'folder-outline',
      label: resolvedCollectionTitle,
    });
  }
  if (scheduledLabel !== null) {
    meta.push({
      key: 'scheduled',
      icon: 'time-outline',
      label: scheduledLabel,
    });
  } else {
    meta.push({
      key: 'slug',
      icon: 'link-outline',
      label: entry.slug,
    });
  }

  return (
    <RichRowShell
      testID={testID ?? `cms-entry-rich-${entry.id}`}
      icon={statusInfo.icon}
      hue={statusInfo.hue}
      title={entry.title}
      subtitle={entry.summary}
      meta={meta}
      trailing={
        <>
          {entry.syncPending ? (
            <Badge label={m.offlineEditQueued} tone="orange" />
          ) : null}
          <Badge label={statusInfo.label} tone={statusInfo.badgeTone} />
        </>
      }
      divider={divider}
      onPress={canManage && onPress ? () => onPress(entry) : undefined}
    />
  );
}

/**
 * Overview queue row with queue icon tile, detail, collection and scheduled-time
 * metadata icons, matching Flutter `_AttentionRow` (`cms_page_widgets.dart:70-100`).
 */
export function CmsAttentionRichRow({
  item,
  queueKind,
  locale = 'en',
  canManage = false,
  divider = false,
  onPress,
  testID,
}: CmsAttentionRichRowProps) {
  const m = getMessages(locale);
  const queueInfo = cmsQueuePresentation(queueKind);
  const statusInfo = cmsStatusPresentation(item.status, m);
  const scheduledLabel = formatCmsScheduledTime(item.scheduledFor, locale);

  const meta: CmsMetaIconItem[] = [
    {
      key: 'collection',
      icon: 'folder-outline',
      label: item.collectionTitle,
    },
  ];
  if (scheduledLabel !== null) {
    meta.push({
      key: 'scheduled',
      icon: 'time-outline',
      label: scheduledLabel,
    });
  }

  return (
    <RichRowShell
      testID={testID ?? `cms-attention-rich-${item.entryId}`}
      icon={queueInfo.icon}
      hue={queueInfo.hue}
      title={item.title}
      subtitle={item.detail}
      meta={meta}
      trailing={<Badge label={statusInfo.label} tone={statusInfo.badgeTone} />}
      divider={divider}
      onPress={canManage && onPress ? () => onPress(item) : undefined}
    />
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  iconTile: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: {
    flex: 1,
    gap: 4,
  },
  metaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
  },
  metaItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  trailing: {
    flexDirection: 'row',
    alignItems: 'center',
  },
});
