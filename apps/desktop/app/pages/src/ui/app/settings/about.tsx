import { Disclosure, DisclosureTitle } from '../../components/disclosure';
import { Copy } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import type { ReactNode } from 'react';
import type { AppFacts } from '../../../../../src/shared/settings';
import { useI18n } from '../../i18n';
import type { MessageKey } from '../../i18n/en';
import { copyText } from '../../lib/clipboard';
import { AppLogo } from '../../routes/apps/app-logo';
import { useIcons, useIconsFailed, useLook } from '../look/look-api';
import { SettingsColumn } from './column';
import { BuildTime } from './build-time';
import { type FactLine, versionInfo } from './fact-lines';
import { useAppFacts } from './mac-api';

const LINKS = [
  ['appAbout.website', 'https://tuturuuu.com'],
  ['appAbout.licence', 'https://github.com/tutur3u/platform/blob/main/LICENSE'],
  ['appAbout.privacy', 'https://tuturuuu.com/privacy'],
] as const satisfies readonly (readonly [MessageKey, string])[];

/** What tells one version from another, in one line under the name. */
function Release({ lines }: { lines: FactLine[] }) {
  return (
    <dl className="flex flex-wrap gap-x-4 gap-y-0.5 text-sm">
      {lines.map(([name, value]) => (
        <div key={name} className="flex min-w-0 items-baseline gap-x-1.5">
          <dt className="text-muted-foreground">{name}</dt>
          <dd className="min-w-0 wrap-anywhere select-text font-medium tabular-nums">
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Versions({
  lines,
  drawn = {},
}: {
  lines: FactLine[];
  /** What is drawn in place of a value, by the name of its line. */
  drawn?: Record<string, ReactNode>;
}) {
  return (
    <dl className="divide-y border-t">
      {lines.map(([name, value]) => (
        <div
          key={name}
          className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-2 text-sm md:px-5"
        >
          <dt className="wrap-anywhere text-muted-foreground">{name}</dt>
          <dd className="min-w-0 wrap-anywhere select-text font-medium tabular-nums">
            {drawn[name] ?? value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function AppCard({ facts }: { facts: AppFacts }) {
  const { t, language } = useI18n();
  const look = useLook();
  const icons = useIcons(look?.badge ?? false);
  const hasFailed = useIconsFailed(look?.badge ?? false);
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
        <div className="min-w-0 grow basis-56 space-y-1">
          <h3 className="wrap-anywhere font-semibold text-lg tracking-tight">
            {facts.name}
          </h3>
          <Release lines={info.release} />
        </div>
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
      <Versions
        lines={info.source}
        drawn={
          info.builtAt === null
            ? {}
            : { [t('appAbout.time')]: <BuildTime at={info.builtAt} /> }
        }
      />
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
      <ul className="flex flex-wrap gap-x-5 gap-y-2 border-t px-4 py-3 text-sm md:px-5">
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
    </section>
  );
}

/** Which app this is, and what to send when something is wrong. */
export default function About() {
  const { t } = useI18n();
  const facts = useAppFacts().data;
  if (!facts || Array.isArray(facts))
    return (
      <p role="status" className="text-muted-foreground text-sm">
        {t('appAbout.unknown')}
      </p>
    );
  return (
    <SettingsColumn>
      <AppCard facts={facts} />
    </SettingsColumn>
  );
}
