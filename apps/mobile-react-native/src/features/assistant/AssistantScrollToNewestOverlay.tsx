import React from 'react';
import { StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { Button, useTheme } from '../../ui';

export interface AssistantScrollToNewestOverlayProps {
  visible: boolean;
  locale?: Locale;
  bottomOffset?: number;
  onPress: () => void;
  testID?: string;
}

/**
 * Matches Flutter `AssistantScrollToBottomOverlay` (`assistant_scroll_to_bottom_overlay.dart`):
 * renders an accessible "Jump to latest" action above the composer only when scrolled away
 * from the newest messages, and stays completely non-interactive/hidden when at the bottom.
 */
export function AssistantScrollToNewestOverlay({
  visible,
  locale = 'en',
  bottomOffset,
  onPress,
  testID = 'assistant-scroll-to-newest',
}: AssistantScrollToNewestOverlayProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  if (!visible) return null;

  return (
    <View
      pointerEvents="box-none"
      style={[styles.container, { bottom: bottomOffset ?? theme.space['3'] }]}
    >
      <Button
        testID={testID}
        label={m.assistantScrollToBottomAction}
        accessibilityLabel={m.assistantScrollToBottomAction}
        icon="arrow-down"
        size="sm"
        variant="secondary"
        onPress={onPress}
        style={theme.shadow.md}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
  },
});
