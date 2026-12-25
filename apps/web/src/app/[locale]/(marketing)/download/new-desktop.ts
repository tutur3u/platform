import type { DesktopPlatform } from '@/lib/desktop-downloads';

/** What the new app cannot do yet. Each one has its own sentence. */
export type NewDesktopLimit =
  | 'early'
  | 'sign_in'
  | 'lumen_data'
  | 'not_encrypted'
  | 'updates'
  | 'unsigned';

export type NewDesktopPackage = {
  // The name the installed app has.
  app: string;
  version: string;
  url: `https://github.com/tutur3u/platform/releases/download/${string}`;
  // In bytes, as the release lists it.
  size: number;
  sha256: string;
  architecture: 'arm64' | 'x64' | 'universal';
  minimumOs: string;
  limits: readonly NewDesktopLimit[];
};

/**
 * The switch for each system. `null` keeps its download as it is. A package
 * makes the new desktop app the main download there, and moves the earlier app
 * to the details. The Mac package also turns the Lumen card into a small link.
 */
export const NEW_DESKTOP: Readonly<
  Record<DesktopPlatform, NewDesktopPackage | null>
> = {
  macos: null,
  windows: null,
  linux: null,
};

/** An app without sign-in has nothing to sync, so the page can't promise it. */
export const syncsEverywhere = () =>
  Object.values(NEW_DESKTOP).every((item) => !item?.limits.includes('sign_in'));
