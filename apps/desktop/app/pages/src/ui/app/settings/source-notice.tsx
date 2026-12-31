import { ArrowUpRight } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Fragment } from 'react';
import {
  type Engine,
  LGPL,
  type Library,
  type LibrarySource,
  librarySource,
} from '../../../../../src/shared/libraries';
import type { AppFacts } from '../../../../../src/shared/settings';
import { SettingsRow } from '../../components/settings-section';
import { useI18n } from '../../i18n';
import type { MessageKey } from '../../i18n/en';

/** Each promises only what its links offer. */
const USES: Record<Exclude<LibrarySource['is'], 'kit'>, MessageKey> = {
  same: 'appAbout.sourceSame',
  upstream: 'appAbout.sourceUpstream',
  unknown: 'appAbout.sourceUnknown',
};

/** Names stay as they are. The other two say what they have to do with it. */
const NAMES: Record<Library, { name: string } | { key: MessageKey }> = {
  webkit: { name: 'WebKit' },
  tinycc: { name: 'TinyCC' },
  bun: { key: 'appAbout.sourceBun' },
  electron: { key: 'appAbout.sourceElectron' },
};

function LicenceTexts() {
  const { t } = useI18n();
  return (
    <>
      {t('appAbout.sourceNotListed')}{' '}
      {LGPL.map(({ name, address }, at) => (
        <Fragment key={name}>
          {at > 0 && ', '}
          <a
            href={address}
            target="_blank"
            rel="noreferrer"
            className="underline underline-offset-4"
          >
            {name}
          </a>
        </Fragment>
      ))}
      .
    </>
  );
}

/** What the licences of the libraries ask the app to say, and to allow. */
export function SourceNotice({
  facts,
  engine,
}: {
  facts: AppFacts | null;
  /** What the app's own list of licences says of it. */
  engine: Engine | null;
}) {
  const { t } = useI18n();
  // Until both are read, nothing here is known about this app.
  const source: LibrarySource | null =
    facts &&
    engine &&
    librarySource({
      channel: facts.channel,
      version: facts.version,
      libraries: engine.libraries,
      electron: facts.runtime.electron,
    });
  const nameOf = (of: Library) => {
    const one = NAMES[of];
    return 'key' in one ? t(one.key) : one.name;
  };
  const links: { name: string; version?: string; address: string }[] =
    source?.is === 'kit'
      ? [{ name: t('appAbout.sourceOpen'), address: source.address }]
      : source?.is === 'same'
        ? [{ name: t('appAbout.sourceSameOpen'), address: source.address }]
        : source?.is === 'upstream'
          ? source.links.map((one) => ({ ...one, name: nameOf(one.of) }))
          : [];
  return (
    <SettingsRow
      wide
      label={
        <p className="font-normal leading-relaxed">
          {!source ? (
            t('appAbout.sourceParts')
          ) : source.is === 'kit' ? (
            t('appAbout.sourceUses')
          ) : (
            <>
              {t('appAbout.sourceParts')}{' '}
              {engine?.isListed ? (
                t('appAbout.sourceListed')
              ) : (
                <LicenceTexts />
              )}{' '}
              {t(USES[source.is])}
            </>
          )}
        </p>
      }
      hint={<p className="pt-1 leading-relaxed">{t('appAbout.sourceMay')}</p>}
    >
      {links.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {links.map(({ name, version, address }) => (
            <li key={name} className="min-w-0">
              <Button
                asChild
                variant="outline"
                size="sm"
                className="h-auto max-w-full whitespace-normal py-2"
              >
                <a href={address} target="_blank" rel="noreferrer">
                  {name}
                  {version && (
                    <span className="font-mono text-muted-foreground">
                      {version}
                    </span>
                  )}
                  <ArrowUpRight aria-hidden="true" />
                </a>
              </Button>
            </li>
          ))}
        </ul>
      )}
    </SettingsRow>
  );
}
