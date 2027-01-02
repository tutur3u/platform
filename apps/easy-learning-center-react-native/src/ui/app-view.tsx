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
import { StagingRefused, StagingWatch } from './server-choice';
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
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const { ready, user, controller, notices, signOutProblem } = state;
  const { server, servers, fromAlert } = state;
  const { language, scheme } = preferences;
  const refused = servers !== null && !servers.includes('staging');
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
          ) : user && server === 'staging' && refused ? (
            <StagingRefused
              onProduction={() => session.useServer('production')}
            />
          ) : user && controller && notices ? (
            <HomeScreen
              key={`${server} ${user.id}`}
              user={user}
              controller={controller}
              notices={notices}
              onSignOut={onSignOut}
              preferences={preferences}
              demo={!!services.preview}
              fromAlert={fromAlert}
              server={server}
              onServer={
                // Staging offline can still be left.
                (servers ? servers.length > 1 : server === 'staging')
                  ? session.useServer
                  : undefined
              }
            />
          ) : services.preview ? (
            <DemoLanding preferences={preferences} preview={services.preview} />
          ) : (
            <LoginScreen
              auth={services.auth}
              challenge={services.challenge}
              missingConfig={services.missingConfig}
              signOutProblem={signOutProblem}
              preferences={preferences}
              onOpenSample={onOpenSample}
            />
          )}
          {user && server === 'staging' ? (
            <StagingWatch session={session} />
          ) : null}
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
