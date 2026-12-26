import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { type Locale } from '../../l10n';
import { Badge, Text, useTheme } from '../../ui';
import type { ProfileTimelineItem } from './partsTypes';
import {
  getTimelineItemKindIcon,
  getTimelineItemKindLabel,
  getTimelineItemKindTone,
  getTrimmedTimelineTitle,
  isTimelineItemOpenable,
  resolveTimelineItemRoute,
} from './profilePartsLogic';

export interface ProfileTimelineRowProps {
  item: ProfileTimelineItem;
  timeLabel: string;
  last: boolean;
  inlineTime?: boolean;
  locale: Locale;
  onOpen?: (item: ProfileTimelineItem, route: string) => void;
}

export function ProfileTimelineRow({
  item,
  timeLabel,
  last,
  inlineTime = false,
  locale,
  onOpen,
}: ProfileTimelineRowProps) {
  const theme = useTheme();
  const kindLabel = getTimelineItemKindLabel(item.type, locale);
  const trimmedTitle = getTrimmedTimelineTitle(item);
  const icon = getTimelineItemKindIcon(item.type);
  const tone = getTimelineItemKindTone(item.type);
  const hue = theme.hues[tone];
  const route = resolveTimelineItemRoute(item);
  const openable =
    isTimelineItemOpenable(item.type) && route !== null && Boolean(onOpen);
  const accessibilityLabel = [trimmedTitle, kindLabel, timeLabel]
    .filter(Boolean)
    .join(', ');

  const cardInner = (
    <View
      style={[
        styles.cardBody,
        {
          minHeight: theme.mobile.touchTarget,
          paddingHorizontal: theme.space['3'],
          paddingVertical: theme.space['2'],
          gap: theme.space['1'],
        },
      ]}
    >
      {inlineTime && timeLabel ? (
        <Text variant="numeric" tone="muted" numberOfLines={1}>
          {timeLabel}
        </Text>
      ) : null}
      <Text variant="ui" numberOfLines={2}>
        {trimmedTitle ?? kindLabel}
      </Text>
      {trimmedTitle ? (
        <View style={styles.pillWrap}>
          <Badge label={kindLabel} tone={tone} calm />
        </View>
      ) : null}
    </View>
  );

  const cardSurfaceStyle = {
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.border,
    borderRadius: theme.radius.md,
    borderWidth: 1,
  };

  return (
    <View
      testID={`timeline-row-${item.type}:${item.id}`}
      style={[
        styles.row,
        { gap: theme.space['2'], paddingVertical: theme.space['1.5'] },
      ]}
    >
      {!inlineTime ? (
        <View style={styles.timeGutter}>
          <Text variant="numeric" tone="muted" align="right" numberOfLines={1}>
            {timeLabel}
          </Text>
        </View>
      ) : null}

      <View style={styles.railCol} accessible={false}>
        <View
          style={[
            styles.iconTile,
            {
              backgroundColor: hue.calm,
              borderRadius: theme.radius.md,
            },
          ]}
        >
          <Ionicons
            name={icon}
            size={18}
            color={hue.ink}
            accessible={false}
            importantForAccessibility="no"
          />
        </View>
        {!last ? (
          <View
            style={[
              styles.railLine,
              {
                backgroundColor: theme.colors.border,
                marginTop: theme.space['1'],
              },
            ]}
          />
        ) : null}
      </View>

      <View style={styles.flex}>
        {openable && route && onOpen ? (
          <Pressable
            testID={`timeline-open-${item.type}:${item.id}`}
            accessibilityRole="button"
            accessibilityLabel={accessibilityLabel}
            onPress={() => onOpen(item, route)}
            style={({ pressed }) => [
              cardSurfaceStyle,
              { opacity: pressed ? 0.84 : 1 },
            ]}
          >
            {cardInner}
          </Pressable>
        ) : (
          <View
            accessible
            accessibilityLabel={accessibilityLabel}
            style={cardSurfaceStyle}
          >
            {cardInner}
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  timeGutter: {
    width: 56,
    paddingTop: 10,
  },
  railCol: {
    width: 36,
    alignItems: 'center',
  },
  iconTile: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  railLine: {
    width: 2,
    flex: 1,
    minHeight: 10,
    borderRadius: 1,
  },
  cardBody: {
    justifyContent: 'center',
  },
  pillWrap: {
    marginTop: 2,
  },
});
