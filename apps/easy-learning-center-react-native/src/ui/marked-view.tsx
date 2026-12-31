import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import {
  SafeAreaProvider,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import type { Preferences } from './preferences';
import { themes } from './theme';

type Mark = {
  scheme: Preferences['scheme'];
  testID: string;
  text: string;
  /** What a screen reader says, if more than the text. */
  label?: string;
  /** Beside the text, which is centered without it. */
  action?: ReactNode;
};

/** A bar above every page and dialog of the app inside it. */
export function MarkedView({
  children,
  ...mark
}: Mark & { children: ReactNode }) {
  return (
    <SafeAreaProvider>
      <Bar {...mark} />
      {/* Measures its own insets, so the bar's space is not left free twice. */}
      <View style={styles.fill}>{children}</View>
    </SafeAreaProvider>
  );
}

function Bar({ scheme, testID, text, label, action }: Mark) {
  const { colors } = themes[scheme];
  const { top, left, right } = useSafeAreaInsets();
  return (
    <View
      testID={`${testID}Bar`}
      style={[
        styles.bar,
        {
          backgroundColor: colors.tertiaryContainer,
          paddingTop: top + 4,
          paddingLeft: left + 16,
          paddingRight: right + (action ? 4 : 16),
        },
      ]}
    >
      <Text
        testID={`${testID}Notice`}
        accessibilityLabel={label}
        theme={themes[scheme]}
        variant={action ? 'bodySmall' : 'labelLarge'}
        // Leaves room for the page below at the largest text sizes.
        maxFontSizeMultiplier={1.5}
        style={[
          styles.fill,
          !action && styles.centered,
          { color: colors.onTertiaryContainer },
        ]}
      >
        {text}
      </Text>
      {action}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingBottom: 4,
  },
  centered: { textAlign: 'center' },
});
