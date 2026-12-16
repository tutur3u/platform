import type { BridgeFont } from './font-google';

export type { BridgeFont } from './font-google';

export interface LocalFontSource {
  path: string;
  weight?: string;
  style?: string;
}

export interface LocalFontOptions {
  src: string | readonly LocalFontSource[];
  display?: string;
  weight?: string;
  style?: string;
  adjustFontFallback?: string | false;
  fallback?: readonly string[];
  preload?: boolean;
  variable?: string;
  declarations?: readonly { prop: string; value: string }[];
}

/**
 * Inert `next/font/local` shim matching `startBridgeRscPlugin`'s `fontModule`.
 * Fonts load from CSS (`@font-face`); new code should prefer CSS directly.
 */
export default function localFont(_options?: LocalFontOptions): BridgeFont {
  return {
    className: '',
    variable: '',
    style: { fontFamily: 'inherit' },
  };
}
