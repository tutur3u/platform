import {
  MD3DarkTheme,
  MD3LightTheme,
  type MD3Theme,
  useTheme,
} from 'react-native-paper';

/** Font files by the names `register.tsx` loads them under. */
export const fontFamilies = {
  display: 'Montserrat_800ExtraBold',
  heading: 'Montserrat_700Bold',
  headingItalic: 'Montserrat_700Bold_Italic',
  body: 'Nunito_400Regular',
  italic: 'Nunito_400Regular_Italic',
  strong: 'Nunito_700Bold',
  strongItalic: 'Nunito_700Bold_Italic',
} as const;

/**
 * EASY Learning Center's palette, from https://easynhatrang.com: navy #0f3a61
 * and #07223d, sky #e0f2fe, red #e1251b and yellow #fbbf24 on slate neutrals.
 * Text pairs keep WCAG AA contrast, so status text uses the site's darker red
 * and an amber instead of the plain red and yellow.
 */
const light = {
  primary: '#0f3a61',
  onPrimary: '#ffffff',
  primaryContainer: '#e0f2fe',
  onPrimaryContainer: '#07223d',
  secondary: '#475569',
  onSecondary: '#ffffff',
  secondaryContainer: '#e0f2fe',
  onSecondaryContainer: '#0f3a61',
  tertiary: '#92400e',
  onTertiary: '#ffffff',
  tertiaryContainer: '#fbbf24',
  onTertiaryContainer: '#07223d',
  error: '#b91c1c',
  onError: '#ffffff',
  errorContainer: '#fef2f2',
  onErrorContainer: '#b91c1c',
  background: '#f8fafc',
  onBackground: '#1e293b',
  surface: '#ffffff',
  onSurface: '#1e293b',
  surfaceVariant: '#e2e8f0',
  onSurfaceVariant: '#475569',
  outline: '#64748b',
  outlineVariant: '#e2e8f0',
  inverseSurface: '#07223d',
  inverseOnSurface: '#f8fafc',
  inversePrimary: '#9cdcfc',
  /** The navy panels that carry white and yellow text. */
  hero: '#0f3a61',
  onHero: '#ffffff',
  highlight: '#fbbf24',
  /** The one main action of a screen. */
  accent: '#e1251b',
  onAccent: '#ffffff',
  /** Chart bars other than the current one. */
  chart: '#9cdcfc',
  elevation: {
    level0: 'transparent',
    level1: '#ffffff',
    level2: '#ffffff',
    level3: '#ffffff',
    level4: '#f1f5f9',
    level5: '#e2e8f0',
  },
};

const dark: typeof light = {
  primary: '#9cdcfc',
  onPrimary: '#07223d',
  primaryContainer: '#0f3a61',
  onPrimaryContainer: '#e0f2fe',
  secondary: '#cbd5e1',
  onSecondary: '#07223d',
  secondaryContainer: '#174a78',
  onSecondaryContainer: '#e0f2fe',
  tertiary: '#fbbf24',
  onTertiary: '#07223d',
  tertiaryContainer: '#78350f',
  onTertiaryContainer: '#fef3c7',
  error: '#fca5a5',
  onError: '#450a0a',
  errorContainer: '#7f1d1d',
  onErrorContainer: '#fee2e2',
  background: '#04162a',
  onBackground: '#f1f5f9',
  surface: '#07223d',
  onSurface: '#f1f5f9',
  surfaceVariant: '#1c4267',
  onSurfaceVariant: '#cbd5e1',
  outline: '#94a3b8',
  outlineVariant: '#1c4267',
  inverseSurface: '#e0f2fe',
  inverseOnSurface: '#07223d',
  inversePrimary: '#0f3a61',
  hero: '#0f3a61',
  onHero: '#ffffff',
  highlight: '#fbbf24',
  accent: '#e1251b',
  onAccent: '#ffffff',
  chart: '#2a6496',
  elevation: {
    level0: 'transparent',
    level1: '#07223d',
    level2: '#07223d',
    level3: '#0b2c4d',
    level4: '#0f3559',
    level5: '#1c4267',
  },
};

type Fonts = MD3Theme['fonts'];

const familyOf = (variant: string) => {
  if (/^(display|headlineLarge|headlineMedium)/.test(variant)) {
    return fontFamilies.display;
  }
  if (/^(headline|title)/.test(variant)) return fontFamilies.heading;
  return variant.startsWith('label') ? fontFamilies.strong : fontFamilies.body;
};

const fonts = Object.fromEntries(
  Object.entries(MD3LightTheme.fonts).map(([variant, type]) => [
    variant,
    {
      ...type,
      fontFamily: familyOf(variant),
      // The file already has its weight; asking again makes Android thicken it.
      fontWeight: 'normal',
      letterSpacing: 0,
      // Montserrat is wide; this keeps a month and year on one line.
      ...(variant === 'titleLarge' && { fontSize: 20 }),
    },
  ])
) as Fonts;

export type BrandTheme = Omit<MD3Theme, 'colors'> & {
  colors: MD3Theme['colors'] & typeof light;
};

export const themes: Record<'light' | 'dark', BrandTheme> = {
  light: {
    ...MD3LightTheme,
    roundness: 2,
    fonts,
    colors: { ...MD3LightTheme.colors, ...light },
  },
  dark: {
    ...MD3DarkTheme,
    roundness: 2,
    fonts,
    colors: { ...MD3DarkTheme.colors, ...dark },
  },
};

/** Paper's theme with the brand's own colors. */
export const useBrandTheme = () => useTheme<BrandTheme>();
