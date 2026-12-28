import { StatusBar } from 'expo-status-bar';
import { useEffect, useSyncExternalStore } from 'react';
import { StyleSheet, View } from 'react-native';
import { PaperProvider } from 'react-native-paper';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { AuthService } from '../auth/auth-service';
import type { SecurityChallenge } from '../auth/security-check';
import { StringsProvider } from '../l10n/context';
import type { Language } from '../l10n/strings';
import type { AppSession } from '../state/app-session';
import { useInAppSwitcher } from './app-state';
import { DemoLanding } from './demo-landing';
import { usePreferences } from './preferences';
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
  preview?: {
    marker: string;
    enter: () => void;
    /** True when the sample text changed and has to be read again. */
    setLanguage: (language: Language) => boolean;
  };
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
  const preferences = usePreferences(deviceLanguage);
  const { language, scheme } = preferences;
  const inAppSwitcher = useInAppSwitcher();
  const { preview } = services;

  // The sample family is written in the app's language.
  useEffect(() => {
    if (!preview?.setLanguage(language)) return;
    void controller?.refresh();
    void notices?.refresh();
  }, [preview, language, controller, notices]);

  return (
    <SafeAreaProvider
      style={{ backgroundColor: themes[scheme].colors.background }}
    >
      <PaperProvider theme={themes[scheme]} settings={paperSettings}>
        <StringsProvider language={language}>
          <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
          {!ready ? (
            <LoadingView />
          ) : user && controller && notices ? (
            <HomeScreen
              key={user.id}
              user={user}
              controller={controller}
              notices={notices}
              onSignOut={session.signOut}
              preferences={preferences}
              demo={!!services.preview}
            />
          ) : services.preview ? (
            <DemoLanding preferences={preferences} preview={services.preview} />
          ) : (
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
