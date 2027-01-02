import { Ionicons } from '@expo/vector-icons';
import React, { useMemo } from 'react';
import { View } from 'react-native';
import { SvgXml } from 'react-native-svg';
import { appLogo, hasLogo, logoOf } from './app-logos';
import type { IconName } from './Button';
import { useTheme } from './theme';

export interface AppLogoProps {
  /** The stable ID of the app, the same on every device. */
  readonly app: string;
  readonly size?: number;
  /** Shown for an app that has no logo yet. */
  readonly icon?: IconName;
}

/** The logo of an app, as Tuturuuu Desktop draws it. Its name stands beside it. */
export function AppLogo({
  app,
  size = 36,
  icon = 'apps-outline',
}: AppLogoProps) {
  const theme = useTheme();
  // Home is the platform itself.
  const name = app === 'home' ? 'platform' : logoOf(app);
  const drawing = useMemo(() => (hasLogo(name) ? appLogo(name) : null), [name]);
  return (
    <View
      testID={`app-logo-${drawing ? name : 'none'}`}
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      style={{
        width: size,
        height: size,
        alignItems: 'center',
        justifyContent: 'center',
        ...(!drawing && {
          borderRadius: size * 0.22,
          backgroundColor: theme.colors.accent,
        }),
      }}
    >
      {drawing ? (
        <SvgXml xml={drawing} width={size} height={size} />
      ) : (
        <Ionicons
          name={icon}
          size={size / 2}
          color={theme.colors.foreground}
          accessible={false}
        />
      )}
    </View>
  );
}
