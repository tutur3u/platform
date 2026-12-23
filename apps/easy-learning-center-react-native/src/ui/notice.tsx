import { useEffect } from 'react';
import { AccessibilityInfo, Platform, StyleSheet, View } from 'react-native';
import { Text, useTheme } from 'react-native-paper';

/** Announces text on iOS, which has no live regions. */
export function useAnnouncement(text: string | null): void {
  useEffect(() => {
    if (text && Platform.OS === 'ios') {
      AccessibilityInfo.announceForAccessibility(text);
    }
  }, [text]);
}

export function Notice({ text }: { text: string }) {
  const { colors } = useTheme();
  useAnnouncement(text);
  return (
    <View
      accessibilityLiveRegion="polite"
      style={[styles.box, { backgroundColor: colors.errorContainer }]}
    >
      <Text variant="bodyMedium" style={{ color: colors.onErrorContainer }}>
        {text}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({ box: { padding: 12, borderRadius: 8 } });
