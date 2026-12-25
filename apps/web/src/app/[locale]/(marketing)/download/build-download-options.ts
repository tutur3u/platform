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
  DownloadOption,
  ShownRelease,
} from './download-option';
import {
  NEW_DESKTOP_PROCESSOR,
  type NewDesktopPackage,
  type NewDesktops,
  NO_NEW_DESKTOP,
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

  const limitText = (limit: NewDesktopPackage['limits'][number]) =>
    limit === 'unsigned'
      ? t('windows.unsigned')
      : t(`new_desktop.limits.${limit}`);

  const newOption = (
    platform: DesktopPlatform,
    item: NewDesktopPackage,
    { name, action, details, release }: DownloadOption
  ): DownloadOption => {
    const label = item.build
      ? t('new_desktop.version_build', {
          app: item.app,
          version: item.version,
          build: String(item.build),
        })
      : `${item.app} ${item.version}`;
    const size = sizeLabel(item.size);
    const onMac = platform === 'macos';
    const requirements = t(
      onMac ? 'new_desktop.apple_silicon' : `${platform}.requirements`,
      { version: item.minimumOs }
    );
    // An earlier option without details has no package to offer.
    const keep = action &&
      details && { ...action, label: t('download_earlier') };
    // The hint for users of the separate Lumen app stands in the details only.
    const known = item.limits.filter((limit) => limit !== 'separate_lumen');
    const limits = [
      ...known.map(limitText),
      // Both Mac apps have the same file name. Safari and Firefox don't say
      // that a Mac has an Intel processor.
      ...(onMac
        ? [
            t('new_desktop.replaces'),
            keep ? t('new_desktop.intel_earlier') : t('new_desktop.intel'),
          ]
        : []),
    ];
    return {
      platform,
      name,
      requirements: `${size} · ${requirements}`,
      release: { label, publishedAt: item.publishedAt },
      architecture: NEW_DESKTOP_PROCESSOR[platform],
      action: {
        href: item.url,
        label: t('download_for', { platform: name }),
        shortLabel: t('download'),
        external: false,
      },
      limits,
      keepEarlier:
        keep && item.limits.includes('sign_in')
          ? { release, text: t('new_desktop.keep_earlier'), action: keep }
          : undefined,
      details: {
        version: label,
        size,
        note: onMac
          ? t('new_desktop.mac_installation', { app: item.app })
          : t(`${platform}.installation`),
        limits: [
          ...limits,
          ...(item.limits.includes('separate_lumen')
            ? [limitText('separate_lumen')]
            : []),
        ],
        links: [],
        sha256: item.sha256,
      },
      earlier:
        keep && details
          ? {
              name: t('earlier_app', { platform: name }),
              details: {
                ...details,
                links: [keep, ...details.links],
              },
            }
          : undefined,
    };
  };

  const desktopOption = (platform: DesktopPlatform): DownloadOption => {
    const earlier = earlierOption(platform);
    const item = newDesktops[platform];
    // An Intel Mac that names itself gets the app that runs on it.
    const wrongProcessor =
      visitor?.detected === platform &&
      visitor.architecture !== null &&
      visitor.architecture !== NEW_DESKTOP_PROCESSOR[platform];
    return item && !wrongProcessor
      ? newOption(platform, item, earlier)
      : earlier;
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
