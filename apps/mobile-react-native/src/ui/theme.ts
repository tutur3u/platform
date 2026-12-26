import React, {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import {
  AccessibilityInfo,
  Platform,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { sorbetTokens } from './tokens';

export type ColorMode = 'light' | 'dark';
export type SorbetPreset = keyof typeof sorbetTokens.presets.palettes;
export type SorbetRadiusMode = keyof typeof sorbetTokens.radius.corners;
export type SorbetDensity = keyof typeof sorbetTokens.control;
export type SorbetFontChoice = 'nunito' | 'noto' | 'system';
export type SorbetHueName = keyof typeof sorbetTokens.hues;
export type TypeStyleName = keyof typeof sorbetTokens.type.styles;
export type SpaceKey = keyof typeof sorbetTokens.space;
export type ShadowLevel = keyof typeof sorbetTokens.shadow.light;

export interface ThemeConfig {
  mode: ColorMode;
  preset: SorbetPreset;
  radius: SorbetRadiusMode;
  density: SorbetDensity;
  font: SorbetFontChoice;
}

export interface ThemeColors {
  ground: string;
  background: string;
  surface: string;
  surfaceSunken: string;
  accent: string;
  border: string;
  borderStrong: string;
  fieldStroke: string;
  foreground: string;
  mutedForeground: string;
  primary: string;
  primaryForeground: string;
  destructive: string;
  destructiveForeground: string;
  ring: string;
  scrim: string;
  hover: string;
}

export interface HueSwatch {
  fill: string;
  calm: string;
  ink: string;
}

export interface ThemeRadii {
  sm: number;
  md: number;
  lg: number;
  xl: number;
  control: number;
  sheet: number;
  popover: number;
  full: number;
}

export interface ThemeTypographyStyle {
  fontFamily: string | undefined;
  fontSize: number;
  lineHeight: number;
  fontWeight: TextStyle['fontWeight'];
  letterSpacing: number;
  textTransform?: TextStyle['textTransform'];
  fontVariant?: TextStyle['fontVariant'];
}

export type ThemeShadowStyle = Pick<
  ViewStyle,
  | 'shadowColor'
  | 'shadowOffset'
  | 'shadowOpacity'
  | 'shadowRadius'
  | 'elevation'
>;

export interface Theme {
  mode: ColorMode;
  preset: SorbetPreset;
  radiusMode: SorbetRadiusMode;
  density: SorbetDensity;
  font: SorbetFontChoice;
  colors: ThemeColors;
  hues: Record<SorbetHueName, HueSwatch>;
  space: typeof sorbetTokens.space;
  radius: ThemeRadii;
  control: (typeof sorbetTokens.control)[SorbetDensity];
  typography: Record<TypeStyleName, ThemeTypographyStyle>;
  shadow: Record<ShadowLevel, ThemeShadowStyle>;
  motion: typeof sorbetTokens.motion;
  mobile: typeof sorbetTokens.mobile;
  focus: {
    width: number;
    offset: number;
  };
}

const DEFAULT_CONFIG: ThemeConfig = {
  mode: 'light',
  preset: 'sorbet',
  radius: 'soft',
  density: 'comfortable',
  font: 'system',
};

function resolveFontFamily(
  family: 'sans' | 'mono',
  choice: SorbetFontChoice
): string | undefined {
  if (family === 'mono') {
    return Platform.select({
      ios: 'Menlo',
      android: 'monospace',
      default: 'monospace',
    });
  }
  if (choice === 'nunito') {
    return sorbetTokens.type.families.sans[0];
  }
  if (choice === 'noto') {
    return sorbetTokens.type.families.sans[1];
  }
  return undefined;
}

function toFontWeight(weight: number): TextStyle['fontWeight'] {
  switch (weight) {
    case 400:
      return '400';
    case 500:
      return '500';
    case 600:
      return '600';
    case 700:
      return '700';
    case 800:
      return '800';
    default:
      return '400';
  }
}

function buildTypography(
  font: SorbetFontChoice
): Record<TypeStyleName, ThemeTypographyStyle> {
  const styles = sorbetTokens.type.styles;
  const entries = Object.keys(styles) as TypeStyleName[];
  const result = {} as Record<TypeStyleName, ThemeTypographyStyle>;

  for (const name of entries) {
    const token = styles[name];
    const size = 'mobileSize' in token ? token.mobileSize : token.size;
    const isUppercase = 'uppercase' in token && token.uppercase === true;
    const isTabular = 'tabular' in token && token.tabular === true;

    result[name] = {
      fontFamily: resolveFontFamily(
        token.family === 'mono' ? 'mono' : 'sans',
        font
      ),
      fontSize: size,
      lineHeight: Math.round(size * token.lineHeight),
      fontWeight: toFontWeight(token.weight),
      letterSpacing: Number((size * token.tracking).toFixed(2)),
      ...(isUppercase ? { textTransform: 'uppercase' } : {}),
      ...(isTabular ? { fontVariant: ['tabular-nums'] } : {}),
    };
  }

  return result;
}

function buildShadows(
  mode: ColorMode,
  shadowColor: string
): Record<ShadowLevel, ThemeShadowStyle> {
  const dark = mode === 'dark';
  return {
    sm: {
      shadowColor,
      shadowOffset: { width: 0, height: 1 },
      shadowOpacity: dark ? 0.35 : 0.08,
      shadowRadius: 3,
      elevation: 1,
    },
    md: {
      shadowColor,
      shadowOffset: { width: 0, height: 6 },
      shadowOpacity: dark ? 0.45 : 0.14,
      shadowRadius: 12,
      elevation: 4,
    },
    lg: {
      shadowColor,
      shadowOffset: { width: 0, height: 12 },
      shadowOpacity: dark ? 0.55 : 0.18,
      shadowRadius: 20,
      elevation: 8,
    },
  };
}

function buildHues(
  mode: ColorMode,
  preset: SorbetPreset
): Record<SorbetHueName, HueSwatch> {
  const hueNames = Object.keys(sorbetTokens.hues) as SorbetHueName[];
  const highContrastInks =
    preset === 'high-contrast'
      ? sorbetTokens.presets.palettes['high-contrast'][mode].inks
      : null;

  const result = {} as Record<SorbetHueName, HueSwatch>;
  for (const name of hueNames) {
    const base = sorbetTokens.hues[name][mode];
    result[name] = {
      fill: base.fill,
      calm: base.calm,
      ink: highContrastInks ? highContrastInks[name] : base.ink,
    };
  }
  return result;
}

export function createTheme(partial: Partial<ThemeConfig> = {}): Theme {
  const config: ThemeConfig = { ...DEFAULT_CONFIG, ...partial };
  const baseColor = sorbetTokens.color[config.mode];
  const palette = sorbetTokens.presets.palettes[config.preset][config.mode];
  const corners = sorbetTokens.radius.corners[config.radius];

  const colors: ThemeColors = {
    ground: palette.ground,
    background: palette.surface,
    surface: palette.card,
    surfaceSunken: baseColor['surface-sunken'],
    accent: palette['accent-soft'],
    border: palette.hairline,
    borderStrong: palette.input,
    fieldStroke:
      config.preset === 'high-contrast'
        ? palette.input
        : baseColor['field-stroke'],
    foreground: palette.ink,
    mutedForeground: palette['muted-ink'],
    primary: palette.accent,
    primaryForeground: palette['accent-ink'],
    destructive: baseColor.destructive,
    destructiveForeground: baseColor['destructive-foreground'],
    ring: palette.ring,
    scrim: baseColor.scrim,
    hover: baseColor.hover,
  };

  return {
    mode: config.mode,
    preset: config.preset,
    radiusMode: config.radius,
    density: config.density,
    font: config.font,
    colors,
    hues: buildHues(config.mode, config.preset),
    space: sorbetTokens.space,
    radius: {
      sm: corners.sm,
      md: corners.md,
      lg: corners.lg,
      xl: corners.xl,
      control: corners.control,
      sheet: corners.sheet,
      popover: corners.popover,
      full: sorbetTokens.radius.full,
    },
    control: sorbetTokens.control[config.density],
    typography: buildTypography(config.font),
    shadow: buildShadows(
      config.mode,
      config.mode === 'dark' ? baseColor.background : baseColor.foreground
    ),
    motion: sorbetTokens.motion,
    mobile: sorbetTokens.mobile,
    focus: {
      width:
        config.preset === 'high-contrast'
          ? sorbetTokens.focus.highContrastWidth
          : sorbetTokens.focus.width,
      offset: sorbetTokens.focus.offset,
    },
  };
}

export const lightTheme: Theme = createTheme({ mode: 'light' });
export const darkTheme: Theme = createTheme({ mode: 'dark' });

const ThemeContext = createContext<Theme>(lightTheme);
const ReducedMotionContext = createContext<boolean>(false);

export interface ThemeProviderProps {
  theme?: Theme;
  mode?: ColorMode;
  preset?: SorbetPreset;
  radius?: SorbetRadiusMode;
  density?: SorbetDensity;
  font?: SorbetFontChoice;
  reducedMotion?: boolean;
  children: React.ReactNode;
}

export function ThemeProvider({
  theme,
  mode = 'light',
  preset = 'sorbet',
  radius = 'soft',
  density = 'comfortable',
  font = 'system',
  reducedMotion,
  children,
}: ThemeProviderProps) {
  const [systemReducedMotion, setSystemReducedMotion] = useState(false);

  useEffect(() => {
    if (reducedMotion !== undefined) return;
    let active = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        if (active) setSystemReducedMotion(enabled);
      })
      .catch(() => {
        // Keep false when platform cannot report reduced-motion state.
      });

    const subscription = AccessibilityInfo.addEventListener(
      'reduceMotionChanged',
      setSystemReducedMotion
    );
    return () => {
      active = false;
      subscription.remove();
    };
  }, [reducedMotion]);

  const resolvedTheme = useMemo(
    () => theme ?? createTheme({ mode, preset, radius, density, font }),
    [theme, mode, preset, radius, density, font]
  );

  const isReducedMotion = reducedMotion ?? systemReducedMotion;

  return React.createElement(
    ReducedMotionContext.Provider,
    { value: isReducedMotion },
    React.createElement(
      ThemeContext.Provider,
      { value: resolvedTheme },
      children
    )
  );
}

export function useTheme(): Theme {
  return useContext(ThemeContext);
}

export function useReducedMotion(): boolean {
  return useContext(ReducedMotionContext);
}
