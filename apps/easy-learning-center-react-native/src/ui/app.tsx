import { StatusBar } from 'expo-status-bar';
import { useState, useSyncExternalStore } from 'react';
import { useColorScheme } from 'react-native';
import { PaperProvider } from 'react-native-paper';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { AuthService } from '../auth/auth-service';
import type { SecurityChallenge } from '../auth/security-check';
import { StringsProvider } from '../l10n/context';
import type { Language } from '../l10n/strings';
import type { AppSession } from '../state/app-session';
import { HomeScreen } from './home-screen';
import { paperSettings } from './icon';
import { LoginScreen } from './login-screen';
import { themes } from './theme';

export type AppServices = {
  auth: AuthService;
  session: AppSession;
  challenge: SecurityChallenge;
  missingConfig: string[];
  language: Language;
};

export function App({ services }: { services: AppServices }) {
  const { session } = services;
  const { ready, user, controller } = useSyncExternalStore(
    session.subscribe,
    session.getSnapshot
  );
  const [language, setLanguage] = useState(services.language);
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';

  return (
    <SafeAreaProvider>
      <PaperProvider theme={themes[scheme]} settings={paperSettings}>
        <StringsProvider language={language}>
          <StatusBar style="auto" />
          {!ready ? null : user && controller ? (
            <HomeScreen
              key={user.id}
              user={user}
              controller={controller}
              onSignOut={session.signOut}
              onLanguage={setLanguage}
            />
          ) : (
            <LoginScreen
              auth={services.auth}
              challenge={services.challenge}
              missingConfig={services.missingConfig}
            />
          )}
        </StringsProvider>
      </PaperProvider>
    </SafeAreaProvider>
  );
}
