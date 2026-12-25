import type { DesktopPlatform } from '@/lib/desktop-downloads';
import { readPublishedAt } from '@/lib/published-at';

/** What people should know first. Each one has its own sentence. */
export type NewDesktopLimit =
  | 'sign_in'
  | 'lumen_data'
  | 'lumen_link'
  | 'lumen_tar'
  | 'unsigned';

export type NewDesktopPackage = {
  // The name the installed app has.
  app: string;
  version: string;
  // The page leaves these out when the release does not name them.
  build?: number;
  publishedAt?: string;
  url: string;
  // In bytes, as the release lists it.
  size: number;
  sha256: string;
  minimumOs: string;
  limits: readonly NewDesktopLimit[];
};

/** Reads the package from the address that names the newest public version. */
export type NewestPackage = Pick<NewDesktopPackage, 'limits'> & {
  newest: true;
};

export type NewDesktops = Readonly<
  Record<DesktopPlatform, NewDesktopPackage | null>
>;

/**
 * The switch for each system. `null` keeps its download as it is. A package
 * makes the new desktop app the main download there, and moves the earlier app
 * to the details. The Mac package also links the earlier app below the button,
 * and turns the Lumen card into a small link.
 * With `newest`, that happens once a version is public, and ends when none is.
 */
export const NEW_DESKTOP: Omit<NewDesktops, 'macos'> & {
  readonly macos: NewDesktopPackage | NewestPackage | null;
} = {
  macos: {
    newest: true,
    limits: ['lumen_tar', 'sign_in', 'lumen_data', 'lumen_link'],
  },
  windows: null,
  linux: null,
};

export const NO_NEW_DESKTOP: NewDesktops = {
  macos: null,
  windows: null,
  linux: null,
};

/** The one processor each system's package runs on. */
export const NEW_DESKTOP_PROCESSOR = {
  macos: 'arm64',
  windows: 'x64',
  linux: 'x64',
} as const satisfies Record<DesktopPlatform, string>;

/** Without every way to sign in, the page can't promise sync to everyone. */
export const syncsEverywhere = (apps: NewDesktops) =>
  Object.values(apps).every((item) => !item?.limits.includes('sign_in'));

export const NEWEST_MAC_DOWNLOADS = 'https://tuturuuu.com/desktop/download/';
const MAC_APP = 'Tuturuuu';
const MAC_FILE = 'Tuturuuu-macos-arm64.dmg';

const record = (value: unknown) =>
  typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : {};
const matching = (value: unknown, pattern: RegExp) =>
  typeof value === 'string' && pattern.test(value) ? value : null;

/**
 * Reads what `latest.json` says about the newest Mac app. It is null while no
 * version is public. Anything unexpected throws, so it never becomes a link.
 */
export function parseNewestMac(
  value: unknown
): Omit<NewDesktopPackage, 'limits'> | null {
  const latest = record(value);
  if (latest.version === null) return null;
  const image = record(record(latest.files).image);
  const version = matching(
    latest.version,
    /^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}$/
  );
  const minimumOs = matching(latest.macos, /^[1-9]\d{0,2}(?:\.\d{1,3}){0,2}$/);
  const sha256 = matching(image.sha256, /^[a-f0-9]{64}$/);
  if (
    !version ||
    !minimumOs ||
    !sha256 ||
    latest.name !== MAC_APP ||
    latest.processor !== NEW_DESKTOP_PROCESSOR.macos ||
    image.name !== MAC_FILE ||
    !Number.isSafeInteger(image.size) ||
    Number(image.size) <= 0
  )
    throw new Error('latest.json is not as expected');
  const { build } = latest;
  const publishedAt = readPublishedAt(latest.published);
  return {
    app: MAC_APP,
    version,
    ...(Number.isSafeInteger(build) && Number(build) > 0
      ? { build: Number(build) }
      : {}),
    ...(publishedAt ? { publishedAt } : {}),
    url: `${NEWEST_MAC_DOWNLOADS}${version}/${MAC_FILE}`,
    size: Number(image.size),
    sha256,
    minimumOs: minimumOs.replace(/(?:\.0+)+$/, ''),
  };
}
