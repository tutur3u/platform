import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { type Locale } from '../../l10n';
import { Card, Checkbox, IconButton, ListRow, Text, useTheme } from '../../ui';
import { formatDriveBytes, type DriveEntry, type DriveViewMode } from './types';

export interface DriveEntryRowProps {
  entry: DriveEntry;
  locale?: Locale;
  viewMode?: DriveViewMode;
  selecting: boolean;
  selected: boolean;
  moreLabel: string;
  onPress: (entry: DriveEntry) => void;
  onLongPress: (entry: DriveEntry) => void;
  onMore: (entry: DriveEntry) => void;
}

export const DriveEntryRow = React.memo(function DriveEntryRow({
  entry,
  locale = 'en',
  viewMode = 'list',
  selecting,
  selected,
  moreLabel,
  onPress,
  onLongPress,
  onMore,
}: DriveEntryRowProps) {
  const theme = useTheme();
  const subtitle = entry.isFolder
    ? undefined
    : [
        entry.size !== undefined && entry.size !== null
          ? formatDriveBytes(entry.size, locale)
          : null,
        entry.updatedAtLabel,
      ]
        .filter(Boolean)
        .join(' · ');

  if (viewMode === 'grid') {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={entry.name}
        accessibilityState={{ selected }}
        onPress={() => onPress(entry)}
        onLongPress={() => onLongPress(entry)}
        testID={`drive-entry-${entry.name}`}
        style={styles.gridItem}
      >
        <Card
          style={[
            styles.gridCard,
            {
              marginBottom: theme.space['2'],
              backgroundColor: selected
                ? theme.colors.accent
                : theme.colors.surface,
            },
          ]}
        >
          <View style={[styles.gridHeader, { gap: theme.space['2'] }]}>
            <Ionicons
              name={entry.isFolder ? 'folder-outline' : 'document-outline'}
              size={24}
              color={
                entry.isFolder
                  ? theme.hues.blue.ink
                  : theme.colors.mutedForeground
              }
              accessible={false}
              importantForAccessibility="no"
            />
            {selecting ? (
              <Checkbox
                checked={selected}
                accessibilityLabel={entry.name}
                onChange={() => onPress(entry)}
                testID={`drive-entry-checkbox-${entry.name}`}
              />
            ) : (
              <IconButton
                icon="ellipsis-horizontal"
                accessibilityLabel={`${moreLabel} ${entry.name}`}
                onPress={() => onMore(entry)}
                testID={`drive-entry-more-${entry.name}`}
              />
            )}
          </View>
          <Text variant="ui-sm" numberOfLines={2}>
            {entry.name}
          </Text>
          {subtitle ? (
            <Text variant="small" tone="muted" numberOfLines={1}>
              {subtitle}
            </Text>
          ) : null}
        </Card>
      </Pressable>
    );
  }

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={entry.name}
      accessibilityState={{ selected }}
      onPress={() => onPress(entry)}
      onLongPress={() => onLongPress(entry)}
      testID={`drive-entry-${entry.name}`}
    >
      <Card padded={false} style={{ marginBottom: theme.space['2'] }}>
        <ListRow
          title={entry.name}
          subtitle={subtitle}
          leadingIcon={entry.isFolder ? 'folder-outline' : 'document-outline'}
          leadingTone={entry.isFolder ? 'blue' : 'default'}
          selected={selected}
          trailing={
            selecting ? (
              <Checkbox
                checked={selected}
                accessibilityLabel={entry.name}
                onChange={() => onPress(entry)}
                testID={`drive-entry-checkbox-${entry.name}`}
              />
            ) : (
              <IconButton
                icon="ellipsis-horizontal"
                accessibilityLabel={`${moreLabel} ${entry.name}`}
                onPress={() => onMore(entry)}
                testID={`drive-entry-more-${entry.name}`}
              />
            )
          }
        />
      </Card>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  gridItem: { flex: 1 },
  gridCard: { flex: 1, gap: 6 },
  gridHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
});
