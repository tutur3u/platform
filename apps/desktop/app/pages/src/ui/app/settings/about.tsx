import { Disclosure, DisclosureTitle } from '../../components/disclosure';
import { Copy, Gift, RefreshCw } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { type ReactNode, useLayoutEffect } from 'react';
import type { AppFacts, UpdateNow } from '../../../../../src/shared/settings';
import {
  SettingsRow,
  SettingsSection,
  showPart,
} from '../../components/settings-section';
import { type Language, useI18n } from '../../i18n';
import type { MessageKey } from '../../i18n/en';
import { copyText } from '../../lib/clipboard';
import { dateLocale } from '../../lib/dates';
import { AppLogo } from '../../routes/apps/app-logo';
import { useIcons, useIconsFailed, useLook } from '../look/look-api';
import { SettingsColumn } from './column';
import { type FactLine, versionInfo } from './fact-lines';
import { settingsHere } from './list';
import { checkForUpdate, useAppFacts } from './mac-api';

const LINKS = [
  ['appAbout.website', 'https://tuturuuu.com'],
  ['appAbout.licence', 'https://github.com/tutur3u/platform/blob/main/LICENSE'],
  ['appAbout.privacy', 'https://tuturuuu.com/privacy'],
] as const satisfies readonly (readonly [MessageKey, string])[];

const STATES: Record<UpdateNow['is'], MessageKey> = {
  idle: 'appAbout.updatesIdle',
  checking: 'appAbout.updatesChecking',
  none: 'appAbout.updatesNone',
  loading: 'appAbout.updatesLoading',
  ready: 'appAbout.updatesReady',
  failed: 'appAbout.updatesFailed',
};
const timeIn = (language: Language, at: number) =>
  new Intl.DateTimeFormat(dateLocale(language), {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(at);

function Versions({ lines }: { lines: FactLine[] }) {
  return (
    <dl className="divide-y border-t">
      {lines.map(([name, value]) => (
        <div
          key={name}
          className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-2 text-sm md:px-5"
        >
          <dt className="wrap-anywhere text-muted-foreground">{name}</dt>
          <dd className="min-w-0 wrap-anywhere select-text font-medium tabular-nums">
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function AppCard({ facts }: { facts: AppFacts }) {
  const { t, language } = useI18n();
  const look = useLook();
  const icons = useIcons(true);
  const hasFailed = useIconsFailed(true);
  const picture = icons?.find(({ id }) => id === look?.icon)?.picture;
  // Not every app can change its icon. Until that is known, its place is empty.
  const hasNone =
    !picture && (look?.icon === null || hasFailed || Boolean(look && icons));
  const info = versionInfo(facts, t, language);
  const copy = async () => {
    const done = await copyText(info.copy);
    if (done) toast.success(t('appAbout.copied'));
    else toast.error(t('appAbout.notCopied'));
  };
  return (
    <section aria-label={facts.name} className="rounded-xl border bg-card">
      <div className="flex flex-wrap items-center gap-4 p-4 md:px-5">
        <div className="grid size-16 shrink-0 place-items-center">
          {picture && (
            <img
              src={picture}
              alt=""
              width={64}
              height={64}
              className="size-16 object-contain"
              draggable={false}
            />
          )}
          {hasNone && <AppLogo app="platform" className="size-12" />}
        </div>
        <h3 className="min-w-0 grow basis-36 wrap-anywhere font-semibold text-lg tracking-tight">
          {facts.name}
        </h3>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-auto max-w-full whitespace-normal py-2"
          onClick={() => void copy()}
        >
          <Copy aria-hidden="true" />
          {t('appAbout.copy')}
        </Button>
      </div>
      <Versions lines={info.overview} />
      <Disclosure className="border-t">
        <DisclosureTitle className="cursor-pointer rounded-lg px-4 py-3 font-medium text-sm md:px-5">
          {t('appAbout.details')}
        </DisclosureTitle>
        <h4 className="px-4 pb-2 font-semibold text-sm md:px-5">
          {t('appAbout.runtime')}
        </h4>
        <Versions lines={info.runtime} />
        <h4 className="border-t px-4 py-2 font-semibold text-sm md:px-5">
          {t('appAbout.tools')}
        </h4>
        <Versions lines={info.tools} />
      </Disclosure>
    </section>
  );
}

function Updates({
  updates,
  children,
}: {
  updates: UpdateNow | null;
  children?: ReactNode;
}) {
  const { t, language } = useI18n();
  const isBusy =
    updates?.is === 'checking' ||
    updates?.is === 'loading' ||
    updates?.is === 'ready';
  return (
    <SettingsSection id="updates" title={t('place.updates')}>
      {updates ? (
        <SettingsRow
          label={<span role="status">{t(STATES[updates.is])}</span>}
          hint={
            updates.at === null
              ? undefined
              : t('appAbout.updatesAt', { when: timeIn(language, updates.at) })
          }
        >
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isBusy}
            onClick={() => void checkForUpdate()}
          >
            <RefreshCw aria-hidden="true" />
            {t('appAbout.check')}
          </Button>
        </SettingsRow>
      ) : (
        <SettingsRow label={t('appAbout.updatesByHand')}>{null}</SettingsRow>
      )}
      {children}
    </SettingsSection>
  );
}

/** Which app this is, whether there is a newer one, and what to send when something is wrong. */
export default function About({ part }: { part?: string }) {
  const { t } = useI18n();
  const facts = useAppFacts().data;
  useLayoutEffect(() => {
    if (part === 'updates') showPart(part);
  }, [part]);
  if (!facts || Array.isArray(facts))
    return (
      <p role="status" className="text-muted-foreground text-sm">
        {t('appAbout.unknown')}
      </p>
    );
  const hasNews = settingsHere({ lock: false, lumen: false }).some(
    ({ id }) => id === 'whats-new'
  );
  return (
    <SettingsColumn>
      <AppCard facts={facts} />
      <Updates updates={facts.updates}>
        {hasNews && (
          <SettingsRow label={t('appAbout.news')}>
            <Button asChild variant="outline" size="sm">
              <a href="#/settings/whats-new">
                <Gift aria-hidden="true" />
                {t('appAbout.newsOpen')}
              </a>
            </Button>
          </SettingsRow>
        )}
      </Updates>
      <ul className="settings-section-heading flex flex-wrap gap-x-5 gap-y-2 text-sm">
        {LINKS.map(([name, address]) => (
          <li key={name}>
            <a
              href={address}
              target="_blank"
              rel="noreferrer"
              className="rounded-sm text-muted-foreground underline underline-offset-4 hover:text-foreground"
            >
              {t(name)}
            </a>
          </li>
        ))}
      </ul>
    </SettingsColumn>
  );
}
