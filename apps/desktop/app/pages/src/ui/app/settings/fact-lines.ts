import {
  buildNumber,
  buildTime,
  revision,
  systemOf,
  v8Of,
  versionOf,
} from '../../../../../src/shared/about';
import type { AppFacts } from '../../../../../src/shared/settings';
import type { MessageKey } from '../../i18n/en';
import { dateLocale } from '../../lib/dates';

// Replaced by the Bun process that bundles these pages, never the host runtime.
declare const DESKTOP_PAGES_BUN: string;
const pagesBun =
  typeof DESKTOP_PAGES_BUN === 'string' ? DESKTOP_PAGES_BUN : null;

export const CHANNELS = {
  stable: 'appAbout.stable',
  nightly: 'appAbout.nightly',
  canary: 'appAbout.canary',
  dev: 'appAbout.dev',
} as const satisfies Record<AppFacts['channel'], MessageKey>;

export type FactLine = [name: string, value: string];
type Translate = (key: MessageKey) => string;

/** The overview and disclosure share this allowlist with Copy, even when closed. */
export function versionInfo(
  facts: AppFacts,
  t: Translate,
  language: string,
  bundledWith = pagesBun
) {
  const missing = t('appAbout.unavailable');
  const { channel } = facts;
  const at = buildTime(facts.time);
  const date = at
    ? new Intl.DateTimeFormat(dateLocale(language), {
        dateStyle: 'medium',
        timeStyle: 'medium',
        timeZone: 'UTC',
      }).format(new Date(at))
    : null;
  const release: FactLine[] = [
    [t('appAbout.version'), versionOf(facts.shown ?? facts.version) ?? missing],
    [
      t('appAbout.channel'),
      typeof channel === 'string' && Object.hasOwn(CHANNELS, channel)
        ? t(CHANNELS[channel])
        : missing,
    ],
    [t('appAbout.build'), String(buildNumber(facts.build) ?? missing)],
  ];
  const source: FactLine[] = [
    [t('appAbout.revision'), revision(facts.commit)?.slice(0, 12) ?? missing],
    [t('appAbout.time'), date ? `${date} UTC` : missing],
  ];
  const overview = [...release, ...source];

  const versions = facts.runtime;
  const chrome = versionOf(versions?.chrome);
  const chromium = versionOf(versions?.chromium);
  const runtime: FactLine[] = [
    ['Electron', versionOf(versions?.electron) ?? missing],
  ];
  if (chrome && chromium && chrome !== chromium)
    runtime.push(['Chromium', chromium], ['Chrome', chrome]);
  else runtime.push(['Chromium / Chrome', chromium ?? chrome ?? missing]);
  runtime.push(
    ['Node.js', versionOf(versions?.node) ?? missing],
    ['V8', v8Of(versions?.v8) ?? missing],
    [t('appAbout.system'), systemOf(facts.system) ?? missing]
  );

  const tools: FactLine[] = [['Bun', versionOf(bundledWith) ?? missing]];
  const lines = [...overview, ...runtime, ...tools];
  const builtAt = at === null ? null : Date.parse(at);
  const copy = [
    'Tuturuuu',
    ...lines.map(([name, value]) => `${name}: ${value}`),
  ].join('\n');
  return { release, source, overview, runtime, tools, lines, copy, builtAt };
}

/** Flat view for consumers that don't display the disclosure. */
export function factLines(facts: AppFacts, t: Translate, language: string) {
  return versionInfo(facts, t, language).lines;
}
