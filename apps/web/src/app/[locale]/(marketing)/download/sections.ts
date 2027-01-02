import { getLaunchableApp } from '@tuturuuu/utils/launchable-apps';
import { confetti } from '@/components/landing/flagship/confetti';
import {
  escapeCopy,
  escapeText,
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
import { channelPicker, nightlyPanel } from './channel';
import { type DownloadCopy, downloadCopy, messages } from './copy';
import type {
  DownloadAction,
  DownloadNote,
  DownloadOption,
  NotePart,
} from './download-option';
import { LUMEN_MAC_URL, LUMEN_RELEASES_URL } from './lumen';
import { qrCode } from './qr';
import { inline, refineScript } from './script';

const docsOrigin =
  getLaunchableApp('docs')?.productionUrl ?? 'https://docs.tuturuuu.com';
const CLI_DOCS_URL = `${docsOrigin}/reference/packages/sdk`;

/** Escapes a text and keeps "92 MB" or "Windows 10" on one line. */
const esc = (text: string) =>
  escapeText(text).replace(
    /(?<=\d) (?=[MG]B\b)|(?<=Windows|macOS|iPadOS|Android|Ubuntu) (?=\d)/g,
    '&nbsp;'
  );

/** No new line starts with the dot between two facts. */
const line = (facts: string) => esc(facts).replaceAll(' · ', '&nbsp;· ');

type Options = Record<DownloadPlatform, DownloadOption>;

export type DownloadView = {
  locale: Locale;
  detected: DownloadPlatform;
  architecture: DesktopArchitecture;
  options: Options;
};

type Text = (key: Parameters<DownloadCopy>[0]) => string;

// Systems the browser may name after the server has answered.
const refinements: Partial<
  Record<DownloadPlatform, readonly DownloadPlatform[]>
> = { macos: ['ios'], web: ['android', 'macos', 'windows', 'linux'] };

const phones = ['ios', 'android'] as const;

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

const paragraphs = (texts: readonly string[]) =>
  texts.map((text) => `<p>${esc(text)}</p>`).join('');

const links = (t: Text, actions: readonly DownloadAction[]) =>
  `<div class="dl-links">${actions.map((action) => anchor(t, action, 'link')).join('')}</div>`;

/** Leads to what the page says about a file before it is installed. */
const noteLink = ({ id }: DownloadNote, label: string, extra = '') =>
  `<a class="link" href="#before-${id}">${esc(label)}${extra}</a>`;

/** Everything a visitor with this system needs first. */
function pick(
  t: Text,
  { platform, architecture, action, facts, lead, missing, note }: DownloadOption
) {
  if (!action) return '';
  // Some browsers don't say that a Mac has an Intel processor.
  const others =
    platform === 'macos' && architecture === 'arm64'
      ? t('new_desktop.intel_and_devices')
      : t('other_devices');
  return `<div class="pick" data-platform="${platform}">
      <p class="lead">${esc(lead)}</p>
      ${anchor(t, action, 'btn big pop', confetti())}
      <p class="dl-facts">${line(missing?.note ?? facts)}</p>
      <div class="dl-ways"><a class="link" href="#devices">${others}</a>${note && action.href !== `#before-${note.id}` ? noteLink(note, note.title) : ''}</div>
    </div>`;
}

/** One system in the list. The styles hide the visitor's own. */
function row(
  t: Text,
  { platform, name, action, facts, missing, note }: DownloadOption,
  other = false
) {
  const about = `<span class="sr"> · ${esc(name)}</span>`;
  const button = action
    ? anchor(
        t,
        { ...action, label: action.shortLabel ?? action.label },
        'btn sm',
        about
      )
    : `<span>${t('coming_soon')}</span>`;
  const more =
    note && action?.href !== `#before-${note.id}` && !isMobilePlatform(platform)
      ? noteLink(note, note.shortTitle ?? note.title, about)
      : '';
  return `<li class="dl-row"${other ? '' : ` data-platform="${platform}"`}><div><h4>${esc(name)}</h4><p>${line(missing?.label ?? facts)}</p>${more}</div>${button}</li>`;
}

/** Pictures only: a calendar beside the text, and a phone on small screens. */
function picture(locale: Locale) {
  const demos = personalDemos(escapeCopy(messages[locale].flagship));
  const frame = (position: string, content: string) =>
    `<div class="u ${position}"><div class="in"><div class="slot">${content}</div></div><div class="ring"></div></div>`;
  return `<div class="dl-art" aria-hidden="true" inert>${frame('b', demos.heroCalendar)}${frame('a', demos.heroMira)}</div>`;
}

const computers = ({ macos, windows, linux }: Options) => [
  macos,
  ...(macos.otherMac ? [macos.otherMac] : []),
  windows,
  linux,
];

function devices(t: Text, locale: Locale, options: Options) {
  const { macos, web } = options;
  const card = (group: 'mobile' | 'computer', rows: string, extra = '') =>
    `<article class="dl-card"><h3>${t(`groups.${group}`)}</h3><ul>${rows}</ul>${extra}</article>`;
  const files = computers(options)
    .map((option) => row(t, option, option === macos.otherMac))
    .join('');
  const beta = options.ios.note ?? options.android.note;
  const scan = `<li class="dl-row dl-scan"><p>${t('qr.description')}</p>${qrCode(locale, t('qr.label'))}</li>`;
  const apps = phones.map((platform) => row(t, options[platform])).join('');
  const open = { href: '/login', label: t('web.open'), external: false };
  return `<section class="ch dl-all" id="devices" tabindex="-1" aria-labelledby="devices-title"><div class="wrap">
    <h2 id="devices-title">${t('other_devices')}</h2>
    <div class="dl-pair">
      <div class="dl-side">${card('computer', files)}
        <article class="dl-card dl-web" data-platform="web"><div><h3>${esc(web.name)}</h3><p>${t('web.note')}</p></div>${anchor(t, open, 'btn sm', `<span class="sr"> · ${esc(web.name)}</span>`)}</article></div>
      ${card('mobile', apps + scan, beta ? noteLink(beta, beta.title) : '')}
    </div>
  </div></section>`;
}

const fold = (title: string, content: string, id = '', about = '') =>
  content
    ? `<details class="dl-fold"${id && ` id="${id}"`}><summary><span>${title}${about && `<span class="sr"> · ${about}</span>`}</span></summary><div class="dl-in">${content}</div></details>`
    : '';

/** Names of buttons and menus stand in bold. */
const rich = (text: string) =>
  esc(text).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');

const bullets = (points: readonly string[]) =>
  `<ul class="dl-points">${points.map((text) => `<li>${rich(text)}</li>`).join('')}</ul>`;

function notePart(t: Text, part: NotePart) {
  if ('points' in part) return bullets(part.points);
  const steps = part.steps.map(
    ({ text, action }) =>
      `<li>${[text && rich(text), action && anchor(t, action, 'link')].filter(Boolean).join(' ')}</li>`
  );
  return `<ol class="dl-steps">${steps.join('')}</ol>`;
}

/** What to read before installing: a few open points, the rest folded. */
function before(t: Text, options: Options, primary: DownloadPlatform) {
  const known = [
    options[primary],
    ...computers(options),
    options.ios,
    options.android,
  ].flatMap(({ note }) => (note ? [note] : []));
  if (known.length === 0) return '';
  const groups = Array.from(
    new Map(known.map((note) => [note.id, note])).values(),
    ({ id, system, title, points, sha256, links: actions, folds }) => {
      const entries = [
        ...(sha256
          ? [
              fold(
                t('checksum'),
                `<code class="dl-sum">${sha256}</code>`,
                `before-${id}-checksum`,
                esc(system)
              ),
            ]
          : []),
        ...folds.map((entry) =>
          fold(
            esc(entry.title),
            entry.parts.map((part) => notePart(t, part)).join(''),
            entry.id,
            esc(system)
          )
        ),
      ];
      return `<div class="dl-group" id="before-${id}" tabindex="-1">
      <h3>${esc(system)} · ${esc(title)}</h3>
      ${points.length ? bullets(points) : ''}${actions.length ? links(t, actions) : ''}
      ${entries.length ? `<div class="dl-folds">${entries.join('')}</div>` : ''}
    </div>`;
    }
  );
  return `<section class="dl-know dl-before" aria-labelledby="before"><div class="wrap">
    <h2 id="before">${t('before_install')}</h2>
    <div class="dl-list">${groups.join('')}</div>
  </div></section>`;
}

const localized = (locale: Locale, path: string) =>
  `${locale === 'vi' ? '/vi' : ''}${path}`;

/** For people who come from the separate Lumen app, or keep using it. */
function lumen(t: Text, locale: Locale) {
  const guide = localized(locale, '/changelog?app=lumen');
  return `<h3 id="lumen-title" tabindex="-1">${t('lumen.already')}</h3>
    <p>${t('lumen.tar_note')} <a class="link" href="${guide}">${t('lumen.tar_link')}</a></p>
    ${links(t, [
      {
        href: LUMEN_MAC_URL,
        label: t('lumen.download_lumen'),
        external: false,
      },
      { href: LUMEN_RELEASES_URL, label: t('lumen.all_files'), external: true },
    ])}
    <p>${t('lumen.mac_note')}</p>`;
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
  return `<div class="dl-cli"><p>${t('cli.description')}</p>
    <fieldset class="dl-tools"><legend class="sr">${t('cli.tool')}</legend>${choices.join('')}</fieldset>
    ${commands.join('')}
    ${anchor(t, docs, 'link')}
  </div>`;
}

/** How to install each file, with its checksum. */
function installHelp(t: Text, options: Options) {
  const files = computers(options);
  const earlier = files.flatMap((option) => option.earlier ?? []);
  const entry = ({ name, help }: DownloadOption, link = '') =>
    help
      ? `<h3>${esc(name)}</h3><p>${esc(help.text)}</p>${help.sha256 ? `<code class="dl-sum">${help.sha256}</code>` : ''}${link}`
      : '';
  return [
    ...files.map((option) => entry(option)),
    // No other place on the page leads to these.
    ...earlier.map((option) =>
      entry(option, option.action ? links(t, [option.action]) : '')
    ),
  ].join('');
}

function goodToKnow(t: Text, locale: Locale, options: Options) {
  const files = computers(options);
  // An Intel Mac may lead to the earlier app, where signing in works.
  const noSignIn = [options.macos, options.windows, options.linux].flatMap(
    (option) => option.noSignIn ?? []
  );
  const about = (part: 'older' | 'lumen') =>
    files
      .flatMap((option) => option.about ?? [])
      .filter((item) => item[part].length > 0)
      .map((item) => `<h3>${esc(item.title)}</h3>${paragraphs(item[part])}`)
      .join('');
  const signIn = noSignIn.length
    ? `<div class="dl-one"><b>${t('sign_in.title')}</b><span>${esc(noSignIn.join(' '))}</span><a class="link" href="/login">${t('sign_in.browser')}</a></div>`
    : '';
  return `<section class="dl-know" aria-labelledby="know"><div class="wrap">
    <h2 id="know">${t('good_to_know')}</h2>
    <div class="dl-list">${signIn}
      <div class="dl-one"><span>${t('lumen.tar_question')}</span><a class="link" href="#lumen-title">${t('lumen.tar_check')}</a></div>
      ${fold(t('folds.older_app'), about('older') + lumen(t, locale), 'lumen')}
      ${fold(t('folds.lumen_data'), about('lumen'))}
      ${fold(t('folds.install_help'), installHelp(t, options))}
      ${fold(t('cli.title'), cli(t))}
      <div class="dl-one"><a class="link" href="${localized(locale, '/changelog')}">${t('whats_new')}</a></div>
    </div>
  </div></section>`;
}

export function nightlyMain(locale: Locale, otherSystem: boolean) {
  return `<main id="main" tabindex="-1"><section class="hero"><div class="wrap dl-top">
    <div><h1>${esc(downloadCopy(locale)('title'))}</h1>${channelPicker(locale, true)}
    ${nightlyPanel(locale, otherSystem)}</div>${picture(locale)}
  </div></section></main>`;
}

export function downloadMain({
  locale,
  detected,
  architecture,
  options,
}: DownloadView) {
  const translate = downloadCopy(locale);
  const t: Text = (key) => esc(translate(key));
  const available = DOWNLOAD_PLATFORMS.filter(
    (platform) => options[platform].action !== null
  );
  const primaryOf = (platform: DownloadPlatform) =>
    resolvePrimaryPlatform(
      platform,
      available,
      architecture,
      options[platform].architecture
    );
  const refined = Object.fromEntries(
    (refinements[detected] ?? []).map((platform) => [
      platform,
      primaryOf(platform),
    ])
  );
  const primary = primaryOf(detected);
  const picks = new Set([primary, ...Object.values(refined)]);
  const device = isMobilePlatform(detected) ? 'mobile' : 'desktop';

  return `<main id="main" tabindex="-1" data-detected="${detected}" data-primary="${primary}" data-device="${device}" data-refine="${esc(JSON.stringify(refined))}">${inline(refineScript)}
  <section class="hero"><div class="wrap dl-top">
    <div><h1>${t('title')}</h1>${channelPicker(locale)}
      ${Array.from(picks, (platform) => pick(t, options[platform])).join('')}</div>
    ${picture(locale)}
  </div></section>
  ${devices(t, locale, options)}
  ${before(t, options, primary)}
  ${goodToKnow(t, locale, options)}
</main>`;
}
