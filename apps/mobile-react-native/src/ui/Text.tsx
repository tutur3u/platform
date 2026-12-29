import React from 'react';
import {
  Text as RNText,
  type StyleProp,
  type TextProps as RNTextProps,
  type TextStyle,
} from 'react-native';
import { type SorbetHueName, type TypeStyleName, useTheme } from './theme';

export type TextTone =
  | 'default'
  | 'muted'
  | 'primary'
  | 'onPrimary'
  | 'destructive'
  | 'onDestructive'
  | SorbetHueName;

export interface TextProps extends RNTextProps {
  variant?: TypeStyleName;
  tone?: TextTone;
  align?: TextStyle['textAlign'];
  strikeThrough?: boolean;
  style?: StyleProp<TextStyle>;
}

export function Text({
  variant = 'body',
  tone = 'default',
  align,
  strikeThrough = false,
  allowFontScaling = true,
  style,
  children,
  ...rest
}: TextProps) {
  const theme = useTheme();
  const typeStyle = theme.typography[variant];

  const color = (() => {
    switch (tone) {
      case 'default':
        return theme.colors.foreground;
      case 'muted':
        return theme.colors.mutedForeground;
      case 'primary':
        return theme.colors.primary;
      case 'onPrimary':
        return theme.colors.primaryForeground;
      case 'destructive':
        return theme.colors.destructive;
      case 'onDestructive':
        return theme.colors.destructiveForeground;
      default:
        return theme.hues[tone].ink;
    }
  })();

  return (
    <RNText
      allowFontScaling={allowFontScaling}
      style={[
        typeStyle,
        { color },
        align ? { textAlign: align } : undefined,
        strikeThrough ? { textDecorationLine: 'line-through' } : undefined,
        style,
      ]}
      {...rest}
    >
      {children}
    </RNText>
  );
}
