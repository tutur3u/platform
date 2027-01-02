import 'server-only';
import {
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
} from '@/lib/download-platform';
import type { MobileStoreListings } from '@/lib/mobile-store-listings';
import type { DownloadCopy } from './copy';
import type {
  DownloadAction,
  DownloadNote,
  DownloadOption,
} from './download-option';
import {
  NEW_DESKTOP_PROCESSOR,
  type NewDesktopLimit,
  type NewDesktopPackage,
  type NewDesktopSystem,
  type NewDesktops,
  NO_NEW_DESKTOP,
  systemFor,
} from './new-desktop';

/** The visitor's own computer, as far as the browser names it. */
export type Visitor = {
  detected: DownloadPlatform;
  architecture: DesktopArchitecture;
};

/** In these, records, memories, projects and AI keys can only be read. */
const READ_ONLY_VERSIONS = ['1.1.0', '1.1.1'];

/** One quiet line, without the parts that are not known. */
const line = (...parts: (string | null | undefined)[]) =>
  parts.filter(Boolean).join(' · ');

export function buildDownloadOptions(
  t: DownloadCopy,
  desktop: DesktopRelease | null,
  mobile: MobileStoreListings,
  betaStatus: BetaReleaseStatuses,
  visitor?: Visitor,
  newDesktops: NewDesktops = NO_NEW_DESKTOP
): Record<DownloadPlatform, DownloadOption> {
  const requestAccess: DownloadAction = {
    href: '/contact',
    label: t('request_access'),
    external: false,
  };

  const mobileLinks = (platform: 'ios' | 'android') => {
    const { store, betaUrl } = mobile[platform];
    // A beta is offered once the store pipeline has verified a build, and also
    // while that cannot be read.
    return { store, beta: betaStatus[platform] === null ? null : betaUrl };
  };

  // Both phones share one note, because their betas work the same way.
  const mobileNote = (): DownloadNote | undefined => {
    const phones = (['ios', 'android'] as const).map((platform) => ({
      platform,
      ...mobileLinks(platform),
    }));
    if (!phones.some(({ beta }) => beta)) return undefined;
    return {
      id: 'mobile',
      system: t('groups.mobile'),
      title: t('about_beta'),
      important: [],
      texts: [t('mobile_invite')],
      links: [
        // Without a store, the button already leads to the beta.
        ...phones.flatMap(({ platform, store, beta }) =>
          store && beta
            ? [
                {
                  href: beta,
                  label: line(t('beta_opt_in'), t(`${platform}.name`)),
                  external: true,
                },
              ]
            : []
        ),
        requestAccess,
      ],
    };
  };

  const mobileOption = (platform: 'ios' | 'android'): DownloadOption => {
    const { store, beta } = mobileLinks(platform);
    const status = knownStatus(betaStatus[platform]);
    const release = store
      ? store.release?.version
      : beta && status && line(status.version, status.note);
    return {
      platform,
      name: t(`${platform}.name`),
      lead: t(`lead.${platform}`),
      facts: line(release, t(`${platform}.requirements`)),
      action: store
        ? { href: store.url, label: t('get_app'), external: true }
        : beta
          ? { href: beta, label: t('get_beta'), external: true }
          : requestAccess,
      note: beta ? mobileNote() : undefined,
    };
  };

  const openInBrowser: DownloadAction = {
    href: '/login',
    label: t('web.action'),
    external: false,
  };

  const desktopStatus = knownStatus(betaStatus.desktop);
  // Why a desktop platform has no package, or null when none was published.
  const missingReason = (platform: DesktopPlatform) => {
    const status = desktopStatus;
    if (platform === 'macos' && status?.macos?.state === 'withheld')
      return status.macos.reason === 'withdrawn' ? 'paused' : 'unproven';
    return platform !== 'macos' && status?.desktopComplete ? null : 'unknown';
  };

  // The pipeline note belongs to one exact build.
  const versionOf = (tag: string) => {
    const { version, build } = parseDesktopTag(tag);
    const status = desktopStatus;
    const beta = t('new_desktop.version_beta', { version });
    return status?.version === version && String(status.build) === build
      ? line(beta, status.note)
      : beta;
  };

  const sizeLabel = (bytes: number) =>
    t('size', { size: Math.ceil(bytes / 1024 / 1024) });

  const file = (
    platform: DesktopPlatform,
    name: string,
    href: string
  ): Pick<DownloadOption, 'platform' | 'name' | 'lead' | 'action'> => ({
    platform,
    name,
    lead: t(`lead.${platform}`),
    action: {
      href,
      label: t('download_for', { platform: name }),
      shortLabel: t('download'),
      external: false,
    },
  });

  const unsignedNote = (
    title: 'unsigned' | 'may_be_unsigned',
    sha256: string
  ): DownloadNote => ({
    id: 'windows',
    system: t('windows.name'),
    title: t(`windows.${title}`),
    important: [],
    texts: [`${t('windows.smartscreen')} ${t('windows.installation')}`],
    sha256,
    links: [],
  });

  const earlierOption = (
    platform: DesktopPlatform,
    name = t(`${platform}.name`)
  ): DownloadOption => {
    const download = desktop?.downloads.find(
      (item) => item.platform === platform
    );
    const requirements = t(`${platform}.requirements`, {
      version: download?.minimumOs ?? DESKTOP_PACKAGES[platform].minimumOs,
    });
    if (!download) {
      // Say only what is known, and point to the web app instead of implying
      // a download is coming or available.
      const reason = missingReason(platform);
      const base = {
        platform,
        name,
        lead: t(`lead.${platform}`),
        facts: requirements,
      };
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
    const { sha256 } = download;
    return {
      ...file(platform, name, download.url),
      architecture: download.architecture,
      facts: line(
        versionOf(download.tag),
        download.size === null ? null : sizeLabel(download.size),
        requirements
      ),
      ...(platform === 'windows'
        ? {
            note: unsignedNote(
              download.unsigned ? 'unsigned' : 'may_be_unsigned',
              sha256
            ),
            help: { text: t('windows.legacy_update') },
          }
        : { help: { text: t(`${platform}.installation`), sha256 } }),
    };
  };

  const newOption = (
    platform: DesktopPlatform,
    system: NewDesktopSystem,
    name: string,
    item: NewDesktopPackage
  ): DownloadOption => {
    const { app, limits, sha256 } = item;
    type Sentence = Exclude<
      NewDesktopLimit,
      'beta' | 'no_account' | 'sign_in' | 'unsigned'
    >;
    const said = (...keys: Sentence[]) =>
      keys
        .filter((key) => limits.includes(key))
        .map((key) => t(`new_desktop.${key}`));
    const version = limits.includes('beta')
      ? t('new_desktop.version_beta', { version: item.version })
      : item.version;
    const requirements =
      system === 'macos'
        ? t('new_desktop.apple_silicon', { version: item.minimumOs })
        : system === 'macosIntel'
          ? t('new_desktop.intel_processor', { version: item.minimumOs })
          : t(`${system}.requirements`, { version: item.minimumOs });
    const deliberate = limits.includes('native_gaps');
    const base = file(platform, name, item.url);
    const important = said(
      'native_update',
      'native_update_both',
      'native_gaps',
      'password_store_required',
      'lumen_samples'
    );
    const named = { version: item.version };
    const isReadOnly =
      system === 'macos' && READ_ONLY_VERSIONS.includes(item.version);
    if (isReadOnly) {
      important.push(
        t('new_desktop.native_research_export', named),
        t('new_desktop.native_memories', named),
        t('new_desktop.native_ai_keys', named)
      );
    } else {
      for (const key of [
        'lumen_tar',
        'native_tar_again',
        'native_keys_kept',
      ] as const)
        if (limits.includes(key))
          important.push(t(`new_desktop.${key}`, named));
    }
    important.push(...said('no_tar_export', 'memories_read_only'));
    const restoreTo = (
      restored: '1.0.0' | '1.1.0' | '1.1.1',
      steps: string,
      label: string
    ) => ({
      steps,
      action: {
        href: `/desktop/download/${restored}/Tuturuuu-macos-arm64.dmg`,
        label,
        external: false,
      },
    });
    // People go back to the version they had before. 1.1.1 can't open a planner
    // that has subtasks from 1.1.2, so its steps start with an earlier copy.
    const previous = limits.includes('native_update_both')
      ? restoreTo(
          '1.1.1',
          t('new_desktop.native_restore_copy', named),
          t('new_desktop.native_restore_copy_download')
        )
      : limits.includes('native_update')
        ? restoreTo(
            '1.1.0',
            t('new_desktop.native_restore_previous'),
            t('new_desktop.native_restore_previous_download')
          )
        : undefined;
    const texts = deliberate
      ? [
          ...(isReadOnly
            ? [t('new_desktop.native_details'), t('new_desktop.native_library')]
            : said('native_missing')),
          ...said('lumen_link'),
        ]
      : said(
          'native_details',
          'native_library',
          'no_lumen',
          'no_ai_keys',
          'lumen_link',
          'lumen_link_computer',
          'no_updates'
        );
    const unsigned = limits.includes('unsigned')
      ? unsignedNote('unsigned', sha256)
      : undefined;
    const issues: DownloadNote | undefined =
      important.length + texts.length
        ? {
            id: system,
            system: name,
            title: t('known_issues_in', { version }),
            shortTitle: t('known_issues'),
            important,
            texts,
            links: deliberate && base.action ? [base.action] : [],
            restore:
              previous || isReadOnly
                ? [
                    ...(previous ? [previous] : []),
                    restoreTo(
                      '1.0.0',
                      previous
                        ? t('new_desktop.native_restore_first')
                        : t('new_desktop.native_restore', named),
                      t('new_desktop.native_restore_download')
                    ),
                  ]
                : undefined,
          }
        : undefined;
    const onMac = platform === 'macos';
    return {
      ...base,
      action: deliberate
        ? {
            href: `#before-${system}`,
            label: t('new_desktop.native_review'),
            external: false,
          }
        : base.action,
      lead: limits.includes('no_account')
        ? `${base.lead} ${t('lead.no_account')}`
        : base.lead,
      architecture: NEW_DESKTOP_PROCESSOR[system],
      facts: line(version, sizeLabel(item.size), requirements),
      note: unsigned
        ? { ...unsigned, important, texts: [...unsigned.texts, ...texts] }
        : issues,
      help: {
        text: [
          onMac
            ? t('new_desktop.mac_installation', { app })
            : t(`${platform}.installation`),
          ...said('password_store'),
        ].join(' '),
        sha256: unsigned ? undefined : sha256,
      },
      noSignIn: limits.includes('sign_in')
        ? onMac
          ? t('sign_in.mac')
          : t('sign_in.missing', { platform: name })
        : undefined,
      about: {
        title: t('new_desktop.app_for', { app, version, platform: name }),
        older: [
          // Both Mac apps have the same file name.
          ...(onMac &&
          !limits.includes('native_replaces') &&
          !limits.includes('native_replaces_both')
            ? [t('new_desktop.replaces')]
            : said('native_replaces', 'native_replaces_both')),
          ...(deliberate ? [] : said('lumen_keep')),
          ...said('earlier_beta'),
        ],
        lumen: said('lumen_data', 'lumen_not_encrypted', 'lumen_cloud'),
      },
    };
  };

  // The earlier package stays linked, because people still use it. All about
  // it stands in one place.
  const replaced = (
    platform: DesktopPlatform,
    { action, help, note, ...earlier }: DownloadOption
  ): DownloadOption | undefined =>
    help && action
      ? {
          ...earlier,
          name: t('earlier_app', { platform: t(`${platform}.name`) }),
          action: { ...action, label: t('download_earlier') },
          help: {
            text: [...(note?.texts ?? []), help.text].join(' '),
            sha256: help.sha256 ?? note?.sha256,
          },
        }
      : undefined;

  const macOption = (): DownloadOption => {
    const { macos, macosIntel } = newDesktops;
    if (!macos && !macosIntel) return earlierOption('macos');
    const intelName = t('new_desktop.intel_mac');
    // The earlier app runs on both kinds, so it fills the place of either one.
    const apple = macos
      ? newOption('macos', 'macos', t('macos.name'), macos)
      : earlierOption('macos');
    const intel = macosIntel
      ? newOption('macos', 'macosIntel', intelName, macosIntel)
      : earlierOption('macos', intelName);
    // A Mac that names its processor gets the app that runs on it.
    const onIntel =
      visitor?.detected === 'macos' &&
      systemFor('macos', visitor.architecture) === 'macosIntel';
    const [own, otherMac] = onIntel ? [intel, apple] : [apple, intel];
    return {
      ...own,
      otherMac,
      earlier:
        macos && macosIntel
          ? replaced('macos', earlierOption('macos'))
          : undefined,
    };
  };

  const desktopOption = (platform: 'windows' | 'linux'): DownloadOption => {
    const earlier = earlierOption(platform);
    const system = systemFor(
      platform,
      visitor?.detected === platform ? visitor.architecture : null
    );
    const item = system && newDesktops[system];
    return item
      ? {
          ...newOption(platform, system, earlier.name, item),
          earlier: replaced(platform, earlier),
        }
      : earlier;
  };

  return {
    ios: mobileOption('ios'),
    android: mobileOption('android'),
    macos: macOption(),
    windows: desktopOption('windows'),
    linux: desktopOption('linux'),
    web: {
      platform: 'web',
      name: t('web.name'),
      lead: t('lead.web'),
      facts: t('web.requirements'),
      action: openInBrowser,
    },
  };
}
