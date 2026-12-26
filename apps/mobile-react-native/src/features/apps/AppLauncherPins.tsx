import React, { useMemo, useState } from 'react';
import {
  Pressable,
  StyleSheet,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getMessages } from '../../l10n';
import { Button, Text, useTheme } from '../../ui';
import {
  computePinnedColumns,
  filterUsableApps,
  type AppLauncherPinsProps,
} from './partsTypes';

const ICON_SIZE = 56;

export function AppLauncherPins({
  title,
  apps,
  allowedAppIds,
  hiddenAppIds = [],
  locale = 'en',
  canManage = false,
  containerWidth,
  fontScale = 1,
  onSelectApp,
  onManage,
}: AppLauncherPinsProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const [measuredWidth, setMeasuredWidth] = useState<number>(
    containerWidth ?? 358
  );

  const visiblePinnedApps = useMemo(() => {
    const hiddenSet = new Set(hiddenAppIds);
    return filterUsableApps(apps, allowedAppIds).filter(
      (app) => !hiddenSet.has(app.id) && !app.hidden
    );
  }, [apps, allowedAppIds, hiddenAppIds]);

  const effectiveWidth = containerWidth ?? measuredWidth;
  const columns = computePinnedColumns(effectiveWidth, fontScale);
  const slotWidth = Math.floor((effectiveWidth / columns) * 100) / 100;
  const manageAction = canManage && onManage ? onManage : undefined;
  const showAddInHeader =
    Boolean(manageAction) && visiblePinnedApps.length >= columns;

  const handleLayout = (event: LayoutChangeEvent) => {
    if (containerWidth !== undefined) return;
    const width = event.nativeEvent.layout.width;
    if (width > 0 && Math.abs(width - measuredWidth) > 1) {
      setMeasuredWidth(width);
    }
  };

  if (visiblePinnedApps.length === 0 && !manageAction) {
    return null;
  }

  return (
    <View
      testID="apps-section-pinned"
      onLayout={handleLayout}
      style={{ gap: theme.space['2'] }}
    >
      <View style={styles.headerRow}>
        <Text variant="label" tone="muted" accessibilityRole="header">
          {title}
        </Text>
        {showAddInHeader && manageAction ? (
          <Button
            testID="pinned-add-header"
            label={m.appsAddPin}
            icon="add"
            variant="ghost"
            size="sm"
            onPress={manageAction}
          />
        ) : null}
      </View>

      <View style={[styles.grid, { rowGap: theme.space['3'] }]}>
        {visiblePinnedApps.map((app) => {
          const hue = theme.hues[app.tone ?? 'blue'];
          return (
            <View key={app.id} style={[styles.slot, { width: slotWidth }]}>
              <Pressable
                testID={`pinned-${app.id}`}
                accessibilityRole="button"
                accessibilityLabel={app.name}
                onPress={() => onSelectApp(app)}
                style={({ pressed }) => [
                  styles.tileButton,
                  {
                    maxWidth: Math.min(slotWidth, 104),
                    minHeight: theme.mobile.touchTarget,
                    opacity: pressed ? 0.78 : 1,
                    gap: theme.space['1.5'],
                  },
                ]}
              >
                <View
                  accessible={false}
                  style={[
                    styles.iconTile,
                    {
                      backgroundColor: hue.calm,
                      borderRadius: theme.radius.xl,
                    },
                  ]}
                >
                  <Ionicons
                    name={app.icon}
                    size={24}
                    color={hue.ink}
                    accessible={false}
                    importantForAccessibility="no"
                  />
                </View>
                <Text variant="small" align="center" numberOfLines={2}>
                  {app.name}
                </Text>
              </Pressable>
            </View>
          );
        })}

        {manageAction && !showAddInHeader ? (
          <View style={[styles.slot, { width: slotWidth }]}>
            <Pressable
              testID="pinned-add-tile"
              accessibilityRole="button"
              accessibilityLabel={m.appsAddPin}
              onPress={manageAction}
              style={({ pressed }) => [
                styles.tileButton,
                {
                  maxWidth: Math.min(slotWidth, 104),
                  minHeight: theme.mobile.touchTarget,
                  opacity: pressed ? 0.78 : 1,
                  gap: theme.space['1.5'],
                },
              ]}
            >
              <View
                accessible={false}
                style={[
                  styles.iconTile,
                  styles.addTileIcon,
                  {
                    borderColor: theme.colors.borderStrong,
                    borderRadius: theme.radius.xl,
                  },
                ]}
              >
                <Ionicons
                  name="add"
                  size={22}
                  color={theme.colors.mutedForeground}
                  accessible={false}
                  importantForAccessibility="no"
                />
              </View>
              <Text
                variant="small"
                tone="muted"
                align="center"
                numberOfLines={2}
              >
                {m.appsAddPin}
              </Text>
            </Pressable>
          </View>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 44,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
  },
  slot: {
    alignItems: 'center',
  },
  tileButton: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
    paddingVertical: 4,
  },
  iconTile: {
    width: ICON_SIZE,
    height: ICON_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addTileIcon: {
    borderWidth: 1,
  },
});
