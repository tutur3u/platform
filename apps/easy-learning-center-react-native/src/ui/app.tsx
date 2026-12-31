import { useState, useSyncExternalStore } from 'react';
import type { AuthService } from '../auth/auth-service';
import type { SecurityChallenge } from '../auth/security-check';
import { type Language, translator } from '../l10n/strings';
import type { AppSession } from '../state/app-session';
import { AppView } from './app-view';
import { MarkedView } from './marked-view';
import { usePreferences } from './preferences';
import { SampleView } from './sample-view';

export type AppServices = {
  auth: AuthService;
  session: AppSession;
  challenge: SecurityChallenge;
  missingConfig: string[];
  preview?: {
    marker: string;
    enter: () => void;
    /** True when the sample text changed and has to be read again. */
    setLanguage: (language: Language) => boolean;
  };
  /** Staff builds only: a made-up family without any connection. */
  openSample?: (language: Language) => AppServices;
};

export function App({
  services,
  deviceLanguage,
}: {
  services: AppServices;
  deviceLanguage: Language;
}) {
  const { session, openSample } = services;
  const { user, server } = useSyncExternalStore(
    session.subscribe,
    session.getSnapshot
  );
  const preferences = usePreferences(deviceLanguage);
  const [sample, setSample] = useState<AppServices | null>(null);

  // A real account is never hidden behind the sample.
  if (sample && user) setSample(null);
  if (sample && !user)
    return (
      <SampleView
        services={sample}
        preferences={preferences}
        onLeave={() => setSample(null)}
      />
    );
  const view = (
    <AppView
      services={services}
      preferences={preferences}
      onOpenSample={
        openSample && (() => setSample(openSample(preferences.language)))
      }
    />
  );
  if (!user || server === 'production') return view;
  const t = translator(preferences.language);
  return (
    <MarkedView
      testID="staging"
      scheme={preferences.scheme}
      text={t('staging')}
      label={`${t('server')}: ${t('staging')}`}
    >
      {view}
    </MarkedView>
  );
}
