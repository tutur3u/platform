import React from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView, type Edge } from 'react-native-safe-area-context';
import { IconButton } from './IconButton';
import { Text } from './Text';
import { useTheme } from './theme';

export interface ScreenProps {
  title: string;
  subtitle?: string;
  wrapHeader?: boolean;
  onBack?: () => void;
  backLabel: string;
  headerRight?: React.ReactNode;
  edges?: readonly Edge[];
  avoidKeyboard?: boolean;
  children: React.ReactNode;
  contentStyle?: StyleProp<ViewStyle>;
  testID?: string;
}

export function Screen({
  title,
  subtitle,
  wrapHeader,
  onBack,
  backLabel,
  headerRight,
  edges = ['top', 'left', 'right', 'bottom'],
  avoidKeyboard = true,
  children,
  contentStyle,
  testID,
}: ScreenProps) {
  const theme = useTheme();

  const inner = (
    <View style={[styles.flex, contentStyle]}>
      <View
        style={[
          styles.header,
          {
            minHeight: theme.mobile.headerHeight,
            paddingHorizontal: theme.mobile.gutter,
            borderBottomColor: theme.colors.border,
            backgroundColor: theme.colors.background,
            gap: theme.space['2'],
          },
        ]}
      >
        {onBack ? (
          <IconButton
            icon="chevron-back"
            accessibilityLabel={backLabel}
            onPress={onBack}
            style={styles.backButton}
          />
        ) : null}
        <View style={styles.titleBlock}>
          <Text
            variant="heading"
            accessibilityRole="header"
            numberOfLines={wrapHeader ? undefined : 1}
          >
            {title}
          </Text>
          {subtitle ? (
            <Text
              variant="small"
              tone="muted"
              numberOfLines={wrapHeader ? undefined : 1}
            >
              {subtitle}
            </Text>
          ) : null}
        </View>
        {headerRight ? (
          <View style={[styles.headerRight, { gap: theme.space['1'] }]}>
            {headerRight}
          </View>
        ) : null}
      </View>
      <View style={styles.flex}>{children}</View>
    </View>
  );

  return (
    <SafeAreaView
      testID={testID}
      edges={edges}
      style={[styles.flex, { backgroundColor: theme.colors.background }]}
    >
      {avoidKeyboard ? (
        <KeyboardAvoidingView
          style={styles.flex}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          {inner}
        </KeyboardAvoidingView>
      ) : (
        inner
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  backButton: {
    marginLeft: -8,
  },
  titleBlock: {
    flex: 1,
    gap: 2,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
  },
});
