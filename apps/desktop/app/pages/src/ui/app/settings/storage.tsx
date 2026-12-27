import { useLayoutEffect } from 'react';
import { isAvailable } from '../../../../../src/shared/apps/native-availability';
import { type KeptLine, keptLines } from '../../../../../src/shared/apps/kept';
import { appName } from '../../../../../src/shared/apps/words';
import { SettingsSection, showPart } from '../../components/settings-section';
import { useI18n } from '../../i18n';
import { AppLogo } from '../../routes/apps/app-logo';
import { SettingsColumn } from './column';
import { useAppFacts } from './mac-api';

function Line({ line: { app, places } }: { line: KeptLine }) {
  const { t, language } = useI18n();
  return (
    <li
      id={app === 'chat' ? 'storage-chat' : undefined}
      className="flex items-start gap-3 px-4 py-3 md:px-5"
    >
      <AppLogo app={app} className="mt-0.5 size-7" />
      <div className="min-w-0 flex-1 space-y-1">
        <p className="font-semibold text-sm">{appName(app, language)}</p>
        {places.map(({ says }) => (
          <p key={says[0]} className="text-muted-foreground text-sm">
            {says.map((word) => t(`storage.says.${word}`)).join(' ')}
          </p>
        ))}
      </div>
    </li>
  );
}

/** Settings, Sync and storage. It only says what is so; nothing is chosen here. */
export default function Storage({ part }: { part?: string } = {}) {
  const { t } = useI18n();
  const facts = useAppFacts().data;
  useLayoutEffect(() => {
    if (part === 'chat' && facts) showPart('storage-chat');
  }, [part, facts]);
  if (!facts) return null;
  const { signedIn, hasLumen, hasEngine, apps } = facts;
  const lines = keptLines({ signedIn, hasLumen, hasEngine, own: apps }).filter(
    (line) => isAvailable(line.app)
  );
  const hasBoth = lines.some(({ places }) => places.length > 1);
  return (
    <SettingsColumn hint={hasBoth && t('storage.both')}>
      <SettingsSection id="storage-apps" title={t('storage.apps')}>
        <p className="px-4 py-3 text-muted-foreground text-sm md:px-5">
          {t('storage.privacy')}
        </p>
        <ul className="divide-y">
          {lines.map((line) => (
            <Line key={line.app} line={line} />
          ))}
        </ul>
      </SettingsSection>
    </SettingsColumn>
  );
}
