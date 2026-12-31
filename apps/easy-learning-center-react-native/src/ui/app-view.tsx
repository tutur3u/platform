import { StatusBar } from 'expo-status-bar';
import { useEffect, useSyncExternalStore } from 'react';
import { StyleSheet, View } from 'react-native';
import { PaperProvider } from 'react-native-paper';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { StringsProvider } from '../l10n/context';
import type { AppServices } from './app';
import { useInAppSwitcher } from './app-state';
import { DemoLanding } from './demo-landing';
import type { Preferences } from './preferences';
import { HomeScreen } from './home-screen';
import { paperSettings } from './icon';
import { LoginScreen } from './login-screen';
import { LoadingView } from './state-views';
import { themes } from './theme';

/** The page for one set of services: loading, signed in or signed out. */
export function AppView({
  services,
  preferences,
  onOpenSample,
  onSignOut = services.session.signOut,
}: {
  services: AppServices;
  preferences: Preferences;
  onOpenSample?: () => void;
  onSignOut?: () => Promise<void>;
}) {
  const { session } = services;
  const { ready, user, controller, notices, signOutProblem } =
    useSyncExternalStore(session.subscribe, session.getSnapshot);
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
              onSignOut={onSignOut}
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
              onOpenSample={onOpenSample}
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
