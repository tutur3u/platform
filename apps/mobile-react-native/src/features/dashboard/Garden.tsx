import React from 'react';
import { View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { Text, useTheme } from '../../ui';
import { gardenProgress, type PersonalProgress } from './homeLayout';

export function Garden({
  progress,
  locale,
}: {
  progress: PersonalProgress;
  locale: Locale;
}) {
  const { hues } = useTheme();
  const m = getMessages(locale);
  const { xp, blooms, streak } = gardenProgress(progress);
  return (
    <View style={{ gap: 4 }}>
      <Text tone="green">{formatMessage(m.homeCardsXP, { count: xp })}</Text>
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={{ flexDirection: 'row', alignItems: 'flex-end', height: 48 }}
      >
        {[23, 34, 21, 38, 28, 35, 22].map((height, index) => (
          <View key={index} style={{ flex: 1, alignItems: 'center' }}>
            {index < blooms ? (
              <View
                style={{
                  height,
                  width: 3,
                  borderRadius: 2,
                  backgroundColor: hues.green.fill,
                }}
              >
                <View
                  style={{
                    width: 12,
                    height: 12,
                    top: -5,
                    left: -4,
                    borderRadius: 6,
                    backgroundColor:
                      index % 2 ? hues.orange.fill : hues.purple.fill,
                  }}
                />
                <View
                  style={{
                    width: 8,
                    height: 6,
                    left: -6,
                    borderTopRightRadius: 6,
                    borderBottomLeftRadius: 6,
                    backgroundColor: hues.green.ink,
                  }}
                />
              </View>
            ) : null}
            <View
              style={{
                height: 4,
                width: '96%',
                borderRadius: 2,
                backgroundColor:
                  index < blooms ? hues.green.fill : hues.green.calm,
              }}
            />
          </View>
        ))}
      </View>
      <Text variant="body-sm" tone="muted">
        {formatMessage(m.homeCardsStreak, { count: streak })}
      </Text>
    </View>
  );
}
