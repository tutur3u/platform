import type { DesktopPlatform } from '@/lib/desktop-downloads';
import type { DesktopArchitecture } from '@/lib/download-platform';
import { readPublishedAt } from '@/lib/published-at';

/**
 * What people should know first. Each one has its own sentence, except `beta`,
 * which stands beside the version.
 */
export type NewDesktopLimit =
  | 'beta'
  | 'earlier_beta'
  | 'sign_in'
  | 'lumen_cloud'
  | 'lumen_data'
  | 'lumen_keep'
  | 'lumen_link'
  | 'lumen_link_computer'
  | 'lumen_not_encrypted'
  | 'lumen_samples'
  | 'lumen_tar'
  | 'memories_read_only'
  | 'native_details'
  | 'native_gaps'
  | 'native_keys_kept'
  | 'native_library'
  | 'native_missing'
  | 'native_replaces'
  | 'native_replaces_both'
  | 'native_tar_again'
  | 'native_update'
  | 'native_update_both'
  | 'no_account'
  | 'no_ai_keys'
  | 'no_lumen'
  | 'no_tar_export'
  | 'no_updates'
  | 'password_store'
  | 'password_store_required'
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

/**
 * Like `NewestPackage`, but the file also says which limits its version has.
 * Whoever publishes a version decides that, without a release of the website.
 */
export type ListedPackage = {
  newest: true;
  // The limits the file may name. Their sentences fit this system.
  named: readonly NewDesktopLimit[];
};

/**
 * The limits a file names for its version. Without the field, or with a name
 * this page has no sentence for, the version is not offered.
 */
export function limitsIn(
  { named }: ListedPackage,
  value: unknown
): readonly NewDesktopLimit[] {
  const { limits } = record(value);
  if (!Array.isArray(limits)) throw new Error('The limits are missing');
  const unknown = limits.filter((limit) => !named.includes(limit));
  if (unknown.length || new Set(limits).size !== limits.length)
    throw new Error('The limits are not as expected');
  return named.filter((limit) => limits.includes(limit));
}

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

/**
 * The switch for each system. `null` keeps its download as it is. A package
 * makes the new desktop app the main download there. The earlier app keeps its
 * own row for Macs with Intel, or a link under the install help.
 * With `newest`, that happens once a version is public, and ends when none is.
 */
export const NEW_DESKTOP: Readonly<
  Record<'macos', NewDesktopPackage | NewestPackage | null> &
    Record<
      Exclude<NewDesktopSystem, 'macos'>,
      NewDesktopPackage | ListedPackage | null
    >
> = {
  macos: {
    newest: true,
    limits: [
      'lumen_tar',
      'no_account',
      'sign_in',
      'lumen_data',
      'lumen_link',
      'lumen_keep',
      'lumen_cloud',
      'native_gaps',
      'native_keys_kept',
      'native_missing',
      'native_replaces',
      'native_replaces_both',
      'native_tar_again',
      'native_update',
      'native_update_both',
    ],
    since: {
      native_gaps: '1.1.0',
      native_keys_kept: '1.1.2',
      native_missing: '1.1.2',
      native_replaces: '1.1.1',
      native_replaces_both: '1.1.2',
      native_tar_again: '1.1.2',
      native_update: '1.1.1',
      native_update_both: '1.1.2',
    },
    // What 1.1.2 lacks, its update steps and its way back were checked for that
    // version alone, so each later one needs its own.
    solvedIn: {
      lumen_tar: '1.1.2',
      native_keys_kept: '1.1.3',
      native_missing: '1.1.3',
      native_replaces: '1.1.2',
      native_tar_again: '1.1.3',
      native_update: '1.1.2',
      native_update_both: '1.1.3',
    },
  },
  macosIntel: {
    newest: true,
    named: [
      'beta',
      'no_updates',
      'no_account',
      'sign_in',
      'no_ai_keys',
      'lumen_samples',
      'lumen_cloud',
      'lumen_tar',
      'native_details',
      'native_library',
      'memories_read_only',
      'no_tar_export',
      'lumen_data',
      'lumen_link',
    ],
  },
  // A version whose file is on GitHub is named here in full. The Windows app
  // has no signature yet, so its checksum must not come from the same place.
  windows: null,
  // The same goes for Linux.
  linux: null,
};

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
