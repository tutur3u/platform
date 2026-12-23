import { MD3DarkTheme, MD3LightTheme, type MD3Theme } from 'react-native-paper';

/**
 * Material 3 roles generated from the seed #1B5FAA, the same values Flutter's
 * ColorScheme.fromSeed gives apps/easy-learning-center. The seed is a
 * placeholder until the centre's brand palette is supplied; the roles keep
 * contrast at WCAG AA in both modes.
 */
const light = {
  primary: '#3d5f90',
  onPrimary: '#ffffff',
  primaryContainer: '#d5e3ff',
  onPrimaryContainer: '#234777',
  secondary: '#555f71',
  onSecondary: '#ffffff',
  secondaryContainer: '#d9e3f8',
  onSecondaryContainer: '#3d4758',
  tertiary: '#6e5676',
  onTertiary: '#ffffff',
  tertiaryContainer: '#f8d8fe',
  onTertiaryContainer: '#553f5d',
  error: '#ba1a1a',
  onError: '#ffffff',
  errorContainer: '#ffdad6',
  onErrorContainer: '#93000a',
  background: '#f9f9ff',
  onBackground: '#191c20',
  surface: '#f9f9ff',
  onSurface: '#191c20',
  surfaceVariant: '#e0e2ec',
  onSurfaceVariant: '#43474e',
  outline: '#74777f',
  outlineVariant: '#c4c6cf',
  inverseSurface: '#2e3035',
  inverseOnSurface: '#f0f0f7',
  inversePrimary: '#a7c8ff',
  elevation: {
    level0: 'transparent',
    level1: '#f3f3fa',
    level2: '#ededf4',
    level3: '#e7e8ee',
    level4: '#e7e8ee',
    level5: '#e1e2e9',
  },
};

const dark: typeof light = {
  primary: '#a7c8ff',
  onPrimary: '#03305f',
  primaryContainer: '#234777',
  onPrimaryContainer: '#d5e3ff',
  secondary: '#bdc7dc',
  onSecondary: '#273141',
  secondaryContainer: '#3d4758',
  onSecondaryContainer: '#d9e3f8',
  tertiary: '#dbbde2',
  onTertiary: '#3e2845',
  tertiaryContainer: '#553f5d',
  onTertiaryContainer: '#f8d8fe',
  error: '#ffb4ab',
  onError: '#690005',
  errorContainer: '#93000a',
  onErrorContainer: '#ffdad6',
  background: '#111318',
  onBackground: '#e1e2e9',
  surface: '#111318',
  onSurface: '#e1e2e9',
  surfaceVariant: '#43474e',
  onSurfaceVariant: '#c4c6cf',
  outline: '#8d9199',
  outlineVariant: '#43474e',
  inverseSurface: '#e1e2e9',
  inverseOnSurface: '#2e3035',
  inversePrimary: '#3d5f90',
  elevation: {
    level0: 'transparent',
    level1: '#191c20',
    level2: '#1d2024',
    level3: '#282a2f',
    level4: '#282a2f',
    level5: '#32353a',
  },
};

export const themes: Record<'light' | 'dark', MD3Theme> = {
  light: { ...MD3LightTheme, colors: { ...MD3LightTheme.colors, ...light } },
  dark: { ...MD3DarkTheme, colors: { ...MD3DarkTheme.colors, ...dark } },
};
