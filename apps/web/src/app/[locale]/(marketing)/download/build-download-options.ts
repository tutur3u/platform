import 'server-only';
import {
  type BetaReleaseStatus,
  type BetaReleaseStatuses,
  knownStatus,
} from '@/lib/app-release-status';
import {
  DESKTOP_PACKAGES,
  type DesktopPlatform,
  type DesktopRelease,
} from '@/lib/desktop-downloads';
import {
  type DesktopArchitecture,
  type DownloadPlatform,
  parseDesktopTag,
  type ReleaseVersion,
} from '@/lib/download-platform';
import type { MobileStoreListings } from '@/lib/mobile-store-listings';
import type { DownloadCopy } from './copy';
import type {
  DownloadAction,
  DownloadDetails,
  DownloadOption,
  ShownRelease,
} from './download-option';
import {
  NEW_DESKTOP_PROCESSOR,
  type NewDesktopPackage,
  type NewDesktopSystem,
  type NewDesktops,
  NO_NEW_DESKTOP,
  systemFor,
} from './new-desktop';
import { MOBILE_CHANGELOG_URL } from './release-links';

/** The visitor's own computer, as far as the browser names it. */
export type Visitor = {
  detected: DownloadPlatform;
  architecture: DesktopArchitecture;
};

export function buildDownloadOptions(
  t: DownloadCopy,
  desktop: DesktopRelease | null,
  mobile: MobileStoreListings,
  betaStatus: BetaReleaseStatuses,
  visitor?: Visitor,
  newDesktops: NewDesktops = NO_NEW_DESKTOP
): Record<DownloadPlatform, DownloadOption> {
  const versionLabel = ({ version, build }: ReleaseVersion) =>
    build ? t('version_build', { version, build }) : t('version', { version });
  // The pipeline note is shown verbatim after the localized version.
  const statusLabel = (status: BetaReleaseStatus) => {
    const label = versionLabel({
      version: status.version,
      build: String(status.build),
    });
    return status.note ? `${label} · ${status.note}` : label;
  };
  const requestAccess: DownloadAction = {
    href: '/contact',
    label: t('request_access'),
    external: false,
  };
  const mobileChangelog: DownloadAction = {
    href: MOBILE_CHANGELOG_URL,
    label: t('changelog'),
    external: true,
  };

  const mobileOption = (platform: 'ios' | 'android'): DownloadOption => {
    const { store, betaUrl } = mobile[platform];
    // A beta is offered once the store pipeline has verified a build, and also
    // while that cannot be read. Only a known build has details.
    const offered = betaStatus[platform] !== null;
    const status = knownStatus(betaStatus[platform]);
    const base = {
      platform,
      name: t(`${platform}.name`),
      requirements: t(`${platform}.requirements`),
    };
    const beta = (label: string): DownloadAction[] =>
      offered && betaUrl ? [{ href: betaUrl, label, external: true }] : [];

    if (store)
      return {
        ...base,
        action: { href: store.url, label: t('get_app'), external: true },
        release: store.release
          ? { label: versionLabel(store.release) }
          : undefined,
        details: store.release
          ? {
              version: versionLabel(store.release),
              links: [...beta(t('beta_opt_in')), mobileChangelog],
            }
          : undefined,
      };
    const [join] = beta(t('get_beta'));
    return {
      ...base,
      action: join ?? requestAccess,
      release:
        join && status
          ? { label: statusLabel(status), publishedAt: status.publishedAt }
          : undefined,
      details: status
        ? {
            version: statusLabel(status),
            note: join && t('mobile_invite'),
            links: [...(join ? [requestAccess] : []), mobileChangelog],
          }
        : undefined,
    };
  };

  const desktopStatus = knownStatus(betaStatus.desktop);
  // The verified status, with its note, wins when it describes the same build.
  const desktopRelease = (tag: string): ShownRelease => {
    const release = parseDesktopTag(tag);
    const status = desktopStatus;
    return status &&
      status.version === release.version &&
      String(status.build) === release.build
      ? { label: statusLabel(status), publishedAt: status.publishedAt }
      : { label: versionLabel(release) };
  };

  const openInBrowser: DownloadAction = {
    href: '/login',
    label: t('web.action'),
    external: false,
  };

  // Why a desktop platform has no package, or null when none was published.
  const missingReason = (platform: 'macos' | 'windows' | 'linux') => {
    const status = desktopStatus;
    if (platform === 'macos' && status?.macos?.state === 'withheld')
      return status.macos.reason === 'withdrawn' ? 'paused' : 'unproven';
    return platform !== 'macos' && status?.desktopComplete ? null : 'unknown';
  };

  const sizeLabel = (bytes: number) =>
    t('size', { size: Math.ceil(bytes / 1024 / 1024) });

  const earlierOption = (platform: DesktopPlatform): DownloadOption => {
    const download = desktop?.downloads.find(
      (item) => item.platform === platform
    );
    const name = t(`${platform}.name`);
    const base = {
      platform,
      name,
      requirements: t(`${platform}.requirements`, {
        version: download?.minimumOs ?? DESKTOP_PACKAGES[platform].minimumOs,
      }),
    };
    if (!download) {
      // Say only what is known, and point to the web app instead of implying
      // a download is coming or available.
      const reason = missingReason(platform);
      if (!reason) return { ...base, action: null };
      return {
        ...base,
        action: openInBrowser,
        missing: {
          label: t(`download_${reason}`),
          note: t(`download_${reason}_note`, { platform: name }),
        },
      };
    }
    const release = desktopRelease(download.tag);
    return {
      ...base,
      architecture: download.architecture,
      release,
      action: {
        href: download.url,
        label: t('download_for', { platform: name }),
        shortLabel: t('download'),
        external: false,
      },
      details: {
        version: release.label,
        size: download.size === null ? undefined : sizeLabel(download.size),
        note:
          platform === 'windows'
            ? [
                t(
                  download.unsigned
                    ? 'windows.unsigned'
                    : 'windows.may_be_unsigned'
                ),
                t('windows.installation'),
                t('windows.legacy_update'),
              ].join(' ')
            : t(`${platform}.installation`),
        links: [
          {
            href: download.releaseUrl,
            label: t('release_notes'),
            external: true,
          },
        ],
        sha256: download.sha256,
      },
    };
  };

  const numbers = (version: string, build?: string | null) =>
    build ? t('new_desktop.version_build', { version, build }) : version;

  const newFacts = (platform: DesktopPlatform, item: NewDesktopPackage) => {
    const warnings = [
      ...(item.limits.includes('unsigned') ? [t('windows.unsigned')] : []),
      ...(item.limits.includes('lumen_tar')
        ? [t('new_desktop.lumen_tar')]
        : []),
      ...(item.limits.includes('lumen_link')
        ? [t('new_desktop.lumen_link')]
        : []),
      ...(item.limits.includes('lumen_servers')
        ? [t('new_desktop.lumen_servers')]
        : []),
      ...(item.limits.includes('lumen_samples')
        ? [t('new_desktop.lumen_samples')]
        : []),
    ];
    const version = item.limits.includes('beta')
      ? t('new_desktop.version_beta', { version: item.version })
      : item.version;
    const details: DownloadDetails = {
      version: `${item.app} ${numbers(version, item.build?.toString())}`,
      size: sizeLabel(item.size),
      note: [
        ...warnings,
        platform === 'macos'
          ? t('new_desktop.mac_installation', { app: item.app })
          : t(`${platform}.installation`),
      ].join(' '),
      links: [],
      sha256: item.sha256,
    };
    return { warnings, details };
  };

  const macRequirements = (
    system: 'macos' | 'macosIntel',
    { minimumOs }: NewDesktopPackage
  ) =>
    t(
      `new_desktop.${system === 'macos' ? 'apple_silicon' : 'intel_processor'}`,
      { version: minimumOs }
    );

  /** The new app for the other kind of Mac, when that one is offered too. */
  const siblingOf = (
    system: NewDesktopSystem,
    name: string
  ): DownloadOption['sibling'] => {
    const other =
      system === 'macos'
        ? ('macosIntel' as const)
        : system === 'macosIntel'
          ? ('macos' as const)
          : null;
    const item = other && newDesktops[other];
    if (!item) return undefined;
    const kind = `${name} (${other === 'macos' ? 'Apple silicon' : 'Intel'})`;
    const { details } = newFacts('macos', item);
    return {
      name: kind,
      details: {
        ...details,
        requirements: macRequirements(other, item),
        publishedAt: item.publishedAt,
        links: [
          {
            href: item.url,
            label: t('download_for', { platform: kind }),
            external: false,
          },
        ],
      },
    };
  };

  const newOption = (
    platform: DesktopPlatform,
    system: NewDesktopSystem,
    item: NewDesktopPackage,
    { name, action, details, release }: DownloadOption
  ): DownloadOption => {
    const facts = newFacts(platform, item);
    const onMac = platform === 'macos';
    const signIn = !item.limits.includes('sign_in');
    const requirements =
      system === 'macos' || system === 'macosIntel'
        ? macRequirements(system, item)
        : t(`${system}.requirements`, { version: item.minimumOs });
    // An earlier option without details has no package to offer.
    const keep = action &&
      details && { ...action, label: t('download_earlier') };
    const tag = desktop?.downloads.find((d) => d.platform === platform)?.tag;
    const old = keep && tag ? parseDesktopTag(tag) : null;
    const previous = {
      action: keep || openInBrowser,
      version: old ? numbers(old.version, old.build) : undefined,
    };
    // Safari and Firefox don't say that a Mac has an Intel processor.
    const mayBeIntel = system === 'macos';
    const intel = mayBeIntel ? newDesktops.macosIntel : null;
    const otherwise: DownloadOption['otherwise'] = [];
    if (mayBeIntel && !intel)
      otherwise.push({
        question: t(`new_desktop.${signIn ? 'intel' : 'sign_in_or_intel'}`),
        ...previous,
      });
    else if (!signIn)
      otherwise.push({ question: t('new_desktop.sign_in'), ...previous });
    if (intel)
      otherwise.push({
        question: t('new_desktop.intel'),
        action: {
          href: intel.url,
          label: t('new_desktop.get_intel'),
          external: false,
        },
        version: [
          numbers(intel.version, intel.build?.toString()),
          // The one beside the button is for Apple silicon.
          ...(intel.minimumOs === item.minimumOs
            ? []
            : [t('macos.requirements', { version: intel.minimumOs })]),
        ].join(' · '),
      });
    return {
      platform,
      name,
      requirements: `${facts.details.size} · ${requirements}`,
      release: { label: facts.details.version, publishedAt: item.publishedAt },
      architecture: NEW_DESKTOP_PROCESSOR[system],
      action: {
        href: item.url,
        label: t('download_for', { platform: name }),
        shortLabel: t('download'),
        external: false,
      },
      warnings: facts.warnings,
      account: signIn
        ? undefined
        : system === 'macos'
          ? `${t('new_desktop.no_account')} ${t('new_desktop.google_sign_in_coming')}`
          : t('new_desktop.no_account'),
      otherwise,
      goodToKnow: [
        // Both Mac apps have the same file name.
        ...(onMac
          ? [
              t(
                item.limits.includes('lumen_copy')
                  ? 'new_desktop.replaces_older'
                  : 'new_desktop.replaces'
              ),
            ]
          : []),
        ...(item.limits.includes('lumen_data')
          ? [t('new_desktop.lumen_data')]
          : []),
        ...(item.limits.includes('lumen_keep')
          ? [t('new_desktop.lumen_keep')]
          : []),
        ...(item.limits.includes('lumen_copy')
          ? [t('new_desktop.lumen_copy')]
          : []),
        ...(item.limits.includes('lumen_models')
          ? [t('new_desktop.lumen_models')]
          : []),
        ...(item.limits.includes('lumen_cloud')
          ? [t('new_desktop.lumen_cloud')]
          : []),
        ...(item.limits.includes('password_store')
          ? [t('new_desktop.password_store')]
          : []),
      ],
      details: facts.details,
      sibling: siblingOf(system, name),
      earlier:
        keep && details
          ? {
              name: t('earlier_app', { platform: name }),
              details: {
                ...details,
                publishedAt: release?.publishedAt,
                links: [keep, ...details.links],
              },
            }
          : undefined,
    };
  };

  const desktopOption = (platform: DesktopPlatform): DownloadOption => {
    const earlier = earlierOption(platform);
    // A computer that names its processor gets the app that runs on it.
    const system = systemFor(
      platform,
      visitor?.detected === platform ? visitor.architecture : null
    );
    const item = system && newDesktops[system];
    return item ? newOption(platform, system, item, earlier) : earlier;
  };

  return {
    ios: mobileOption('ios'),
    android: mobileOption('android'),
    macos: desktopOption('macos'),
    windows: desktopOption('windows'),
    linux: desktopOption('linux'),
    web: {
      platform: 'web',
      name: t('web.title'),
      requirements: t('web.requirements'),
      action: openInBrowser,
    },
  };
}
