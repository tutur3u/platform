export interface BridgeFont {
  className: string;
  variable: string;
  style: { fontFamily: string };
}

export interface GoogleFontOptions {
  weight?: string | readonly string[];
  style?: string | readonly string[];
  subsets?: readonly string[];
  display?: string;
  preload?: boolean;
  fallback?: readonly string[];
  adjustFontFallback?: boolean;
  variable?: string;
  axes?: readonly string[];
}

export type GoogleFontLoader = (options?: GoogleFontOptions) => BridgeFont;

/**
 * Inert `next/font/google` shim matching `startBridgeRscPlugin`'s `fontModule`.
 * Fonts load from CSS; new code should prefer plain CSS `font-family` directly.
 */
export function createGoogleFont(family: string): GoogleFontLoader {
  return () => ({
    className: '',
    variable: '',
    style: { fontFamily: family },
  });
}

export const Be_Vietnam_Pro: GoogleFontLoader =
  createGoogleFont('Be Vietnam Pro');
export const Geist: GoogleFontLoader = createGoogleFont('Geist');
export const Geist_Mono: GoogleFontLoader = createGoogleFont('Geist Mono');
export const Inter: GoogleFontLoader = createGoogleFont('Inter');
export const Newsreader: GoogleFontLoader = createGoogleFont('Newsreader');
export const Noto_Sans: GoogleFontLoader = createGoogleFont('Noto Sans');
export const Outfit: GoogleFontLoader = createGoogleFont('Outfit');
