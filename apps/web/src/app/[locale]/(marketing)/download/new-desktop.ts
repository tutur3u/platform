import type { DesktopPlatform } from '@/lib/desktop-downloads';
import type { DesktopArchitecture } from '@/lib/download-platform';
import { readPublishedAt } from '@/lib/published-at';

/**
 * What people should know first. Each one has its own sentence, except `beta`,
 * which stands beside the version.
 */
export type NewDesktopLimit =
  | 'beta'
  | 'sign_in'
  | 'lumen_cloud'
  | 'lumen_copy'
  | 'lumen_data'
  | 'lumen_keep'
  | 'lumen_link'
  | 'lumen_models'
  | 'lumen_samples'
  | 'lumen_servers'
  | 'lumen_tar'
  | 'password_store'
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

/** The systems the new app is made for. Each has its own version. */
export const NEW_DESKTOP_SYSTEMS = [
  'macos',
  'macosIntel',
  'windows',
  'linux',
] as const;

export type NewDesktopSystem = (typeof NEW_DESKTOP_SYSTEMS)[number];

/** Reads the package from the file that names the newest public version. */
export type NewestPackage = Pick<NewDesktopPackage, 'limits'> & {
  newest: true;
  // The first public version each limit no longer applies to.
  solvedIn?: Readonly<Partial<Record<NewDesktopLimit, string>>>;
  // The first public version a limit applies to.
  since?: Readonly<Partial<Record<NewDesktopLimit, string>>>;
};

/** The limits that apply to a version. */
export const limitsOf = (
  { limits, solvedIn = {}, since = {} }: Omit<NewestPackage, 'newest'>,
  version: string
) => {
  const reached = (first?: string) =>
    first !== undefined &&
    version.localeCompare(first, 'en', { numeric: true }) >= 0;
  return limits.filter(
    (limit) =>
      !reached(solvedIn[limit]) && (!since[limit] || reached(since[limit]))
  );
};

export type NewDesktops = Readonly<
  Record<NewDesktopSystem, NewDesktopPackage | null>
>;

/** The first public version that can copy data from the separate Lumen app. */
export const LUMEN_COPY_SINCE = '1.0.3';

/** The first public version whose Lumen engine refuses other local model servers. */
export const LUMEN_SERVERS_SINCE = '1.0.3';

/**
 * The switch for each system. `null` keeps its download as it is. A package
 * makes the new desktop app the main download there, and moves the earlier app
 * to the details. The package for Apple silicon also turns the Lumen card into
 * a small link.
 * With `newest`, that happens once a version is public, and ends when none is.
 */
export const NEW_DESKTOP: Readonly<
  Record<NewDesktopSystem, NewDesktopPackage | NewestPackage | null>
> = {
  macos: {
    newest: true,
    limits: [
      'lumen_tar',
      'lumen_servers',
      'sign_in',
      'lumen_data',
      'lumen_link',
      'lumen_keep',
      'lumen_copy',
      'lumen_models',
      'lumen_cloud',
    ],
    solvedIn: {
      lumen_link: LUMEN_SERVERS_SINCE,
      lumen_keep: LUMEN_COPY_SINCE,
    },
    since: {
      lumen_copy: LUMEN_COPY_SINCE,
      lumen_models: LUMEN_COPY_SINCE,
      lumen_servers: LUMEN_SERVERS_SINCE,
    },
  },
  macosIntel: {
    newest: true,
    limits: ['lumen_tar', 'sign_in', 'lumen_data', 'lumen_link', 'lumen_cloud'],
  },
  windows: {
    newest: true,
    limits: ['beta', 'unsigned', 'lumen_samples', 'sign_in'],
  },
  linux: {
    newest: true,
    limits: ['beta', 'lumen_samples', 'sign_in', 'password_store'],
  },
};

/**
 * The systems that may offer the new app. For any other one, a public version
 * changes nothing. Add a system once every sentence its limits show is true for
 * the version that goes public, and reviewed.
 */
export const OFFERED_SYSTEMS: ReadonlySet<NewDesktopSystem> = new Set([
  'macos',
]);

export const NO_NEW_DESKTOP: NewDesktops = {
  macos: null,
  macosIntel: null,
  windows: null,
  linux: null,
};

/** The one processor each package runs on. */
export const NEW_DESKTOP_PROCESSOR = {
  macos: 'arm64',
  macosIntel: 'x64',
  windows: 'x64',
  linux: 'x64',
} as const satisfies Record<NewDesktopSystem, string>;

/**
 * The package that fits a computer, or null when none is made for it. A Mac
 * that does not name its processor counts as one with Apple silicon.
 */
export function systemFor(
  platform: DesktopPlatform,
  architecture: DesktopArchitecture
): NewDesktopSystem | null {
  if (platform === 'macos' && architecture === 'x64') return 'macosIntel';
  return architecture === null ||
    architecture === NEW_DESKTOP_PROCESSOR[platform]
    ? platform
    : null;
}

/** Without every way to sign in, the page can't promise sync to everyone. */
export const syncsEverywhere = (apps: NewDesktops) =>
  Object.values(apps).every((item) => !item?.limits.includes('sign_in'));

export const NEWEST_DOWNLOADS = 'https://tuturuuu.com/desktop/download/';
const APP = 'Tuturuuu';

/**
 * Where each system's newest version is named, the one file it may offer, and
 * the field with the lowest version of the system it runs on.
 */
export const NEWEST = {
  macos: {
    list: 'latest.json',
    file: 'Tuturuuu-macos-arm64.dmg',
    lowest: 'macos',
  },
  macosIntel: {
    list: 'latest-mac-x64.json',
    file: 'Tuturuuu-macos-x64.dmg',
    lowest: 'macos',
  },
  windows: {
    list: 'latest-windows-x64.json',
    file: 'Tuturuuu-windows-x64-setup.exe',
    lowest: 'windows',
  },
  linux: {
    list: 'latest-linux-x64.json',
    file: 'Tuturuuu-linux-x64.deb',
    lowest: 'linux',
  },
} as const satisfies Record<NewDesktopSystem, object>;

const record = (value: unknown) =>
  typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : {};
const matching = (value: unknown, pattern: RegExp) =>
  typeof value === 'string' && pattern.test(value) ? value : null;

/**
 * Reads what a system's list says about its newest app. It is null while no
 * version is public. Anything unexpected throws, so it never becomes a link.
 */
export function parseNewest(
  system: NewDesktopSystem,
  value: unknown
): Omit<NewDesktopPackage, 'limits'> | null {
  const { list, file, lowest } = NEWEST[system];
  const latest = record(value);
  if (latest.version === null) return null;
  const image = record(record(latest.files).image);
  const version = matching(
    latest.version,
    /^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}$/
  );
  const minimumOs = matching(
    latest[lowest],
    /^[1-9]\d{0,2}(?:\.\d{1,3}){0,2}$/
  );
  const sha256 = matching(image.sha256, /^[a-f0-9]{64}$/);
  if (
    !version ||
    !minimumOs ||
    !sha256 ||
    latest.name !== APP ||
    latest.processor !== NEW_DESKTOP_PROCESSOR[system] ||
    image.name !== file ||
    !Number.isSafeInteger(image.size) ||
    Number(image.size) <= 0
  )
    throw new Error(`${list} is not as expected`);
  const { build } = latest;
  const publishedAt = readPublishedAt(latest.published);
  return {
    app: APP,
    version,
    ...(Number.isSafeInteger(build) && Number(build) > 0
      ? { build: Number(build) }
      : {}),
    ...(publishedAt ? { publishedAt } : {}),
    url: `${NEWEST_DOWNLOADS}${version}/${file}`,
    size: Number(image.size),
    sha256,
    minimumOs: minimumOs.replace(/(?:\.0+)+$/, ''),
  };
}
