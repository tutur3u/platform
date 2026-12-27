import { StatusBar } from 'expo-status-bar';
import { useState, useSyncExternalStore } from 'react';
import { StyleSheet, useColorScheme, View } from 'react-native';
import { PaperProvider } from 'react-native-paper';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { AuthService } from '../auth/auth-service';
import type { SecurityChallenge } from '../auth/security-check';
import { StringsProvider } from '../l10n/context';
import type { Language } from '../l10n/strings';
import type { AppSession } from '../state/app-session';
import { useInAppSwitcher } from './app-state';
import { HomeScreen } from './home-screen';
import { paperSettings } from './icon';
import { LoginScreen } from './login-screen';
import { LoadingView } from './state-views';
import { themes } from './theme';

export type AppServices = {
  auth: AuthService;
  session: AppSession;
  challenge: SecurityChallenge;
  missingConfig: string[];
  preview?: (
    language: Language,
    signedIn: boolean,
    select: (language: Language) => void
  ) => React.ReactNode;
};

export function App({
  services,
  deviceLanguage,
}: {
  services: AppServices;
  deviceLanguage: Language;
}) {
  const { session } = services;
  const { ready, user, controller, notices, signOutProblem } =
    useSyncExternalStore(session.subscribe, session.getSnapshot);
  // Follows the device until the parent picks a language.
  const [picked, setPicked] = useState<Language | null>(null);
  const language = picked ?? deviceLanguage;
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  const inAppSwitcher = useInAppSwitcher();

  return (
    <SafeAreaProvider>
      <PaperProvider theme={themes[scheme]} settings={paperSettings}>
        <StringsProvider language={language}>
          <StatusBar style="auto" />
          {ready && services.preview?.(language, !!user, setPicked)}
          {!ready ? (
            <LoadingView />
          ) : user && controller && notices ? (
            <HomeScreen
              key={user.id}
              user={user}
              controller={controller}
              notices={notices}
              onSignOut={session.signOut}
              onLanguage={setPicked}
            />
          ) : services.preview ? null : (
            <LoginScreen
              auth={services.auth}
              challenge={services.challenge}
              missingConfig={services.missingConfig}
              signOutProblem={signOutProblem}
            />
          )}
        </StringsProvider>
      </PaperProvider>
      {/* Outside the provider, so it also covers menus and dialogs. */}
      {user && inAppSwitcher ? (
        <View
          testID="privacyCover"
          style={[
            StyleSheet.absoluteFill,
            { backgroundColor: themes[scheme].colors.background },
          ]}
        />
      ) : null}
    </SafeAreaProvider>
  );
}
