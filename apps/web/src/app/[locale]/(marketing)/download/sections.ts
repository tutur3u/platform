import { getLaunchableApp } from '@tuturuuu/utils/launchable-apps';
import { confetti } from '@/components/landing/flagship/confetti';
import {
  escapeCopy,
  escapeText as esc,
  type Locale,
} from '@/components/landing/flagship/copy';
import { personalDemos } from '@/components/landing/flagship/demo-day';
import { CLI_INSTALL_COMMANDS } from '@/lib/cli-release';
import {
  DOWNLOAD_PLATFORMS,
  type DesktopArchitecture,
  type DownloadPlatform,
  isMobilePlatform,
  resolvePrimaryPlatform,
} from '@/lib/download-platform';
import { type DownloadCopy, downloadCopy, messages } from './copy';
import type {
  DownloadAction,
  DownloadDetails,
  DownloadOption,
  ShownRelease,
} from './download-option';
import { LUMEN_MAC_URL, LUMEN_RELEASES_URL, lumenMark } from './lumen';
import { type NewDesktops, syncsEverywhere } from './new-desktop';
import { qrCode } from './qr';
import { inline, refineScript } from './script';

const docsOrigin =
  getLaunchableApp('docs')?.productionUrl ?? 'https://docs.tuturuuu.com';
const CLI_DOCS_URL = `${docsOrigin}/reference/packages/sdk`;

type Options = Record<DownloadPlatform, DownloadOption>;

export type DownloadView = {
  locale: Locale;
  detected: DownloadPlatform;
  architecture: DesktopArchitecture;
  options: Options;
  newDesktops: NewDesktops;
};

type Text = (key: Parameters<DownloadCopy>[0]) => string;

// Systems the browser may name after the server has answered.
const refinements: Partial<
  Record<DownloadPlatform, readonly DownloadPlatform[]>
> = { macos: ['ios'], web: ['android', 'macos', 'windows', 'linux'] };

const phones = ['ios', 'android'] as const;
const computers = ['macos', 'windows', 'linux'] as const;

function anchor(
  t: Text,
  { href, label, external }: DownloadAction,
  className: string,
  extra = ''
) {
  const target = external ? ' target="_blank" rel="noopener noreferrer"' : '';
  const note = external ? `<span class="sr"> ${t('opens_new_tab')}</span>` : '';
  return `<a class="${className}" href="${esc(href)}"${target}>${esc(label)}${extra}${note}</a>`;
}

const day = (locale: Locale, publishedAt: string) =>
  `<time datetime="${esc(publishedAt)}">${esc(
    new Date(publishedAt).toLocaleDateString(locale, {
      dateStyle: 'long',
      timeZone: 'UTC',
    })
  )}</time>`;

/** The version, build and date of a download. */
function shown(locale: Locale, release?: ShownRelease) {
  if (!release) return '';
  const { label, publishedAt } = release;
  return `<p class="dl-version">${esc(label)}${publishedAt ? ` · ${day(locale, publishedAt)}` : ''}</p>`;
}

/** The main button for one platform. */
function pick(
  t: Text,
  locale: Locale,
  { platform, otherwise = [], goodToKnow = [], ...option }: DownloadOption
) {
  if (!option.action) return '';
  const line = (text: string, name: string) =>
    `<p class="${name}">${esc(text)}</p>`;
  const warnings = (option.warnings ?? []).map((text) => line(text, 'dl-warn'));
  const account = option.account ? line(option.account, 'dl-account') : '';
  const others = otherwise.map(
    ({ question, action, version }) =>
      `<p class="dl-other">${esc(question)} <span>${anchor(t, action, 'link')}${version ? ` · ${esc(version)}` : ''}</span></p>`
  );
  const know = goodToKnow.length
    ? `<details class="dl-fold"><summary>${t('new_desktop.good_to_know')}</summary>${goodToKnow.map((text) => `<p>${esc(text)}</p>`).join('')}</details>`
    : '';
  return `<div class="pick" data-platform="${platform}">
      ${anchor(t, option.action, 'btn big pop', confetti())}
      ${shown(locale, option.release)}<p>${esc(option.missing?.note ?? option.requirements)}</p>${warnings.join('')}${account}${others.join('')}${know}
    </div>`;
}

function row(t: Text, locale: Locale, { name, ...option }: DownloadOption) {
  const { action, missing, requirements } = option;
  const button = action
    ? anchor(
        t,
        { ...action, label: action.shortLabel ?? action.label },
        'btn sm',
        `<span class="sr"> · ${esc(name)}</span>`
      )
    : `<span>${t('coming_soon')}</span>`;
  return `<li class="dl-row"><div><h4>${esc(name)}</h4>${shown(locale, option.release)}<p>${esc(missing?.label ?? requirements)}</p></div>${button}</li>`;
}

/** Versions, checksums and help for platforms that share the same help. */
function facts(
  t: Text,
  locale: Locale,
  options: readonly Pick<DownloadOption, 'name' | 'details'>[]
) {
  const known = options.flatMap(({ name, details }) =>
    details ? [{ name, ...details }] : []
  );
  if (known.length === 0) return '';
  const version = (item: DownloadDetails) =>
    [
      esc(item.version),
      item.publishedAt && day(locale, item.publishedAt),
      item.size && esc(item.size),
      item.requirements && esc(item.requirements),
    ]
      .filter(Boolean)
      .join(' · ');
  const notes = new Set(known.flatMap(({ note }) => note ?? []));
  const links = new Map(
    known.flatMap(({ links }) => links).map((link) => [link.href, link])
  );
  return `<li>${known
    .map(
      (item) =>
        `<h4>${esc(item.name)}</h4><p>${version(item)}</p>${
          item.sha256
            ? `<p>${t('checksum')}</p><code class="dl-sum">${item.sha256}</code>`
            : ''
        }`
    )
    .join('')}
    ${Array.from(notes, (note) => `<p>${esc(note)}</p>`).join('')}
    <div class="dl-links">${Array.from(links.values(), (link) => anchor(t, link, 'link')).join('')}</div></li>`;
}

/** Pictures only: a calendar beside the text, and a phone on small screens. */
function picture(locale: Locale) {
  const demos = personalDemos(escapeCopy(messages[locale].flagship));
  const frame = (position: string, content: string) =>
    `<div class="u ${position}"><div class="in"><div class="slot">${content}</div></div><div class="ring"></div></div>`;
  return `<div class="dl-art" aria-hidden="true" inert>${frame('b', demos.heroCalendar)}${frame('a', demos.heroMira)}</div>`;
}

function platforms(t: Text, locale: Locale, options: Options) {
  const card = (
    group: 'mobile' | 'computer',
    members: readonly DownloadPlatform[],
    extra = ''
  ) => `<article class="dl-card">
      <h3>${t(`groups.${group}`)}</h3>
      <ul>${members.map((platform) => row(t, locale, options[platform])).join('')}${extra}</ul>
    </article>`;
  const scan = `<li class="dl-row dl-scan"><p>${t('qr.description')}</p>${qrCode(locale, t('qr.label'))}</li>`;
  const known = [
    phones.map((platform) => options[platform]),
    ...computers.flatMap((platform) => {
      const { sibling, earlier } = options[platform];
      return [options[platform], sibling, earlier].flatMap((item) =>
        item ? [[item]] : []
      );
    }),
  ]
    .map((group) => facts(t, locale, group))
    .join('');
  const details = known
    ? `<details class="dl-fold dl-details"><summary>${t('details')}</summary><ul class="dl-card">${known}</ul></details>`
    : '';
  return `<section class="ch dl-all" aria-labelledby="platforms"><div class="wrap">
    <h2 id="platforms">${t('platforms')}</h2>
    <div class="dl-pair">${card('mobile', phones, scan)}${card('computer', computers)}</div>
    <div class="dl-foot">${details}<a class="link" href="/login">${t('web.title')}</a></div>
  </div></section>`;
}

const lumenChangelog = (locale: Locale) =>
  `${locale === 'vi' ? '/vi' : ''}/changelog?app=lumen`;

function lumen(t: Text, locale: Locale) {
  return `<section class="dl-card dl-lumen" id="lumen" tabindex="-1" aria-labelledby="lumen-title">
    ${lumenMark()}
    <h2 id="lumen-title">Lumen <span class="dl-tag">${t('lumen.preview')}</span></h2>
    <p>${t('lumen.description')}</p>
    <div class="dl-do"><a class="btn big inv" href="${LUMEN_MAC_URL}">${t('lumen.download_mac')}</a><p>${t('lumen.mac_note')}</p></div>
    <p>${t('lumen.tar_note')} <a class="link" href="${lumenChangelog(locale)}">${t('lumen.tar_link')}</a></p>
  </section>`;
}

/** Takes the place of the card once the new app is the download for Macs. */
function lumenLink(t: Text, locale: Locale) {
  const all = {
    href: LUMEN_RELEASES_URL,
    label: t('lumen.all_files'),
    external: true,
  };
  return `<section class="dl-lumen-link" id="lumen" tabindex="-1" aria-labelledby="lumen-title">
    <h2 id="lumen-title">${t('lumen.already')}</h2>
    <a class="link" href="${LUMEN_MAC_URL}">${t('lumen.download_lumen')}</a>
    ${anchor(t, all, 'link')}
    <p>${t('lumen.mac_note')} ${t('lumen.tar_note')} <a class="link" href="${lumenChangelog(locale)}">${t('lumen.tar_link')}</a></p>
  </section>`;
}

function cli(t: Text) {
  const tools = Object.entries(CLI_INSTALL_COMMANDS);
  const choices = tools.map(
    ([tool], index) =>
      `<label><input type="radio" name="tool" value="${tool}"${index ? '' : ' checked'}>${tool}</label>`
  );
  const commands = tools.map(
    ([tool, command]) => `<div class="dl-cmd" data-tool="${tool}">
      <code>${esc(command)}</code>
      <button type="button" data-copy="${esc(command)}" data-copied="${t('cli.copied')}" data-failed="${t('cli.copy_failed')}" aria-label="${t('cli.copy')}: ${esc(command)}"><svg viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path class="todo" d="M9 9h11v11H9zM5 15H4V4h11v1"/><path class="done" d="m5 12 5 5 9-10"/></g></svg></button>
      <p role="status"></p>
    </div>`
  );
  const docs = { href: CLI_DOCS_URL, label: t('cli.docs'), external: true };
  return `<section class="dl-card dl-cli" aria-labelledby="cli">
    <h2 id="cli">${t('cli.title')}</h2>
    <p>${t('cli.description')}</p>
    <fieldset class="dl-tools"><legend class="sr">${t('cli.tool')}</legend>${choices.join('')}</fieldset>
    ${commands.join('')}
    ${anchor(t, docs, 'link')}
  </section>`;
}

export function downloadMain({
  locale,
  detected,
  architecture,
  options,
  newDesktops,
}: DownloadView) {
  const translate = downloadCopy(locale);
  const t: Text = (key) => esc(translate(key));
  const available = DOWNLOAD_PLATFORMS.filter(
    (platform) => options[platform].action !== null
  );
  const primary = (platform: DownloadPlatform) =>
    resolvePrimaryPlatform(
      platform,
      available,
      architecture,
      options[platform].architecture
    );
  const refined = Object.fromEntries(
    (refinements[detected] ?? []).map((platform) => [
      platform,
      primary(platform),
    ])
  );
  const picks = new Set([primary(detected), ...Object.values(refined)]);
  const device = isMobilePlatform(detected) ? 'mobile' : 'desktop';

  return `<main id="main" tabindex="-1" data-detected="${detected}" data-primary="${primary(detected)}" data-device="${device}" data-refine="${esc(JSON.stringify(refined))}">${inline(refineScript)}
  <section class="hero"><div class="wrap dl-top">
    <div><h1>${t('title')}</h1><p class="lead">${t(syncsEverywhere(newDesktops) ? 'intro' : 'intro_plain')}</p>
      ${Array.from(picks, (platform) => pick(t, locale, options[platform])).join('')}</div>
    ${picture(locale)}
  </div></section>
  ${platforms(t, locale, options)}
  ${
    newDesktops.macos
      ? `<div class="wrap dl-last">${cli(t)}${lumenLink(t, locale)}</div>`
      : `<div class="wrap dl-pair dl-last">${lumen(t, locale)}${cli(t)}</div>`
  }
</main>`;
}
