import { getMessages, type Locale } from '../../l10n';
import type { SorbetHueName, Theme } from '../../ui';
import {
  clampAssistantThemeIntensity,
  type AssistantAppearanceAccentId,
  type AssistantAppearanceThemeId,
  type AssistantBackgroundStyle,
  type AssistantThemePreferences,
} from './partsTypes';

export interface AssistantThemePreviewPalette {
  backdropBackground: string;
  backdropAccentBand: string | null;
  backdropSecondaryBand: string | null;
  backdropBandOpacity: number;
  borderColor: string;
  userBubbleBackground: string;
  userBubbleText: string;
  assistantBubbleBackground: string;
  assistantBubbleText: string;
}

const THEME_PRIMARY_HUE: Record<
  AssistantAppearanceThemeId,
  SorbetHueName | null
> = {
  classic: null,
  aurora: 'teal',
  sunset: 'orange',
  ocean: 'blue',
  forest: 'green',
  ember: 'yellow',
  blossom: 'pink',
  mono: 'gray',
};

const THEME_SECONDARY_HUE: Record<
  AssistantAppearanceThemeId,
  SorbetHueName | null
> = {
  classic: null,
  aurora: 'purple',
  sunset: 'pink',
  ocean: 'teal',
  forest: 'yellow',
  ember: 'orange',
  blossom: 'purple',
  mono: 'gray',
};

const THEME_RECOMMENDED_ACCENT: Record<
  AssistantAppearanceThemeId,
  AssistantAppearanceAccentId
> = {
  classic: 'neutral',
  aurora: 'teal',
  sunset: 'orange',
  ocean: 'blue',
  forest: 'green',
  ember: 'amber',
  blossom: 'rose',
  mono: 'neutral',
};

const ACCENT_HUE: Record<
  Exclude<AssistantAppearanceAccentId, 'theme' | 'neutral'>,
  SorbetHueName
> = {
  indigo: 'blue',
  blue: 'blue',
  teal: 'teal',
  green: 'green',
  amber: 'yellow',
  orange: 'orange',
  rose: 'pink',
  violet: 'purple',
};

/**
 * Resolves accessible chat preview surfaces using only active Sorbet theme tokens.
 */
export function resolveAssistantThemePreviewColors(
  prefs: AssistantThemePreferences,
  theme: Theme
): AssistantThemePreviewPalette {
  const bgPrimaryHue = THEME_PRIMARY_HUE[prefs.backgroundTheme];
  const bgSecondaryHue = THEME_SECONDARY_HUE[prefs.backgroundTheme];
  const msgHue = THEME_PRIMARY_HUE[prefs.messageTheme];

  const backdropBackground = bgPrimaryHue
    ? theme.hues[bgPrimaryHue].calm
    : theme.colors.surfaceSunken;

  const intensity = clampAssistantThemeIntensity(prefs.intensity);
  const backdropAccentBand =
    prefs.backgroundStyle !== 'solid'
      ? bgPrimaryHue
        ? theme.hues[bgPrimaryHue].fill
        : theme.colors.accent
      : null;

  const backdropSecondaryBand =
    prefs.backgroundStyle === 'ombre'
      ? bgSecondaryHue
        ? theme.hues[bgSecondaryHue].fill
        : theme.colors.accent
      : null;

  const effectiveAccent =
    prefs.textAccent === 'theme'
      ? THEME_RECOMMENDED_ACCENT[prefs.messageTheme]
      : prefs.textAccent;

  const textInk =
    effectiveAccent === 'neutral' || effectiveAccent === 'theme'
      ? theme.colors.foreground
      : theme.hues[ACCENT_HUE[effectiveAccent]].ink;

  const userBubbleBackground = msgHue
    ? theme.hues[msgHue].fill
    : theme.colors.accent;
  const assistantBubbleBackground = msgHue
    ? theme.hues[msgHue].calm
    : theme.colors.surface;

  return {
    backdropBackground,
    backdropAccentBand,
    backdropSecondaryBand,
    backdropBandOpacity:
      prefs.backgroundStyle === 'solid' ? 0 : 0.25 + intensity * 0.65,
    borderColor: theme.colors.border,
    userBubbleBackground,
    userBubbleText: textInk,
    assistantBubbleBackground,
    assistantBubbleText: textInk,
  };
}

export function assistantThemeLabel(
  themeId: AssistantAppearanceThemeId,
  locale: Locale
): string {
  const m = getMessages(locale);
  switch (themeId) {
    case 'classic':
      return m.appearanceThemeClassic;
    case 'aurora':
      return m.appearanceThemeAurora;
    case 'sunset':
      return m.appearanceThemeSunset;
    case 'ocean':
      return m.appearanceThemeOcean;
    case 'forest':
      return m.appearanceThemeForest;
    case 'ember':
      return m.appearanceThemeEmber;
    case 'blossom':
      return m.appearanceThemeBlossom;
    case 'mono':
      return m.appearanceThemeMono;
  }
}

export function assistantTextAccentLabel(
  accentId: AssistantAppearanceAccentId,
  locale: Locale
): string {
  const m = getMessages(locale);
  switch (accentId) {
    case 'theme':
      return m.appearanceAccentTheme;
    case 'neutral':
      return m.appearanceAccentNeutral;
    case 'indigo':
      return m.appearanceAccentIndigo;
    case 'blue':
      return m.appearanceAccentBlue;
    case 'teal':
      return m.appearanceAccentTeal;
    case 'green':
      return m.appearanceAccentGreen;
    case 'amber':
      return m.appearanceAccentAmber;
    case 'orange':
      return m.appearanceAccentOrange;
    case 'rose':
      return m.appearanceAccentRose;
    case 'violet':
      return m.appearanceAccentViolet;
  }
}

export function assistantBackgroundStyleLabel(
  style: AssistantBackgroundStyle,
  locale: Locale
): string {
  const m = getMessages(locale);
  switch (style) {
    case 'solid':
      return m.appearanceBackgroundSolid;
    case 'gradient':
      return m.appearanceBackgroundGradient;
    case 'ombre':
      return m.assistantThemeOmbre;
  }
}
