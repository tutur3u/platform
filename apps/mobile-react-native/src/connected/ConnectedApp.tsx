import { StatusBar } from 'expo-status-bar';
import React, { useMemo, useSyncExternalStore } from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  useColorScheme,
  View,
} from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { AuthService } from '../auth/auth-service';
import type { ProviderAvailability } from '../auth/provider-availability';
import {
  type SecurityChallenge,
  TurnstileChallenge,
} from '../auth/security-check';
import type { ServerAccess } from '../data/workspace-access';
import { getMessages, type Locale } from '../l10n';
import type { AppSession } from '../state/app-session';
import type { AppearanceStore } from '../state/appearance-store';
import { PictureHosts, ThemeProvider, useTheme } from '../ui';
import { useCanaryLink } from './account/useCanaryLink';
import { LoginScreen } from './LoginScreen';
import { SecurityCheckHost } from './SecurityCheckHost';
import { DraftsProvider } from './shell/DraftsContext';
import { type ConnectedFeature, connectedFeatures } from './shell/features';
import { Shell } from './shell/Shell';
import { SignInHoldContext } from './shell/signInHold';

export interface ConnectedServices {
  readonly auth: AuthService;
  readonly session: AppSession;
  readonly server: ServerAccess;
  readonly challenge: SecurityChallenge;
  readonly providers: ProviderAvailability;
  readonly pictureHosts: readonly string[];
  readonly missingConfig: readonly string[];
  readonly keptData: boolean;
  readonly appearance: AppearanceStore;
  /** The language of the phone, as far as the app has it. */
  readonly locale: Locale;
  readonly version: { readonly name: string; readonly build: string };
}

export function ConnectedApp({
  services,
  features = connectedFeatures,
}: {
  readonly services: ConnectedServices;
  readonly features?: readonly ConnectedFeature[];
}) {
  const { appearance } = services;
  const { language, theme } = useSyncExternalStore(
    appearance.subscribe,
    appearance.getSnapshot
  );
  const phone = useColorScheme() === 'dark' ? 'dark' : 'light';
  const mode = theme === 'auto' ? phone : theme;
  const locale = language === 'auto' ? services.locale : language;
  return (
    <SafeAreaProvider>
      <ThemeProvider mode={mode}>
        <StatusBar style={mode === 'dark' ? 'light' : 'dark'} />
        <PictureHosts value={services.pictureHosts}>
          <Root services={services} features={features} locale={locale} />
        </PictureHosts>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

function Root({
  services,
  features,
  locale,
}: {
  readonly services: ConnectedServices;
  readonly features: readonly ConnectedFeature[];
  readonly locale: Locale;
}) {
  const theme = useTheme();
  const { session } = services;
  const { ready, user, controller, notice, refused } = useSyncExternalStore(
    session.subscribe,
    session.getSnapshot
  );
  const { holdSignIn } = session;
  // A link that came before the sign-in is followed after it.
  const [canaryAsked, onCanaryOpened] = useCanaryLink();
  const signInHold = useMemo(
    () => ({ refused, holdSignIn }),
    [refused, holdSignIn]
  );
  if (!ready) {
    return (
      <View
        style={[styles.center, { backgroundColor: theme.colors.background }]}
      >
        <ActivityIndicator
          color={theme.colors.primary}
          accessibilityLabel={getMessages(locale).commonLoading}
        />
      </View>
    );
  }
  if (user && controller) {
    return (
      <DraftsProvider value={session.drafts}>
        <SignInHoldContext value={signInHold}>
          <Shell
            key={user.id}
            user={user}
            controller={controller}
            server={services.server}
            appearance={services.appearance}
            features={features}
            keptData={services.keptData}
            version={services.version}
            locale={locale}
            onSessionEnded={session.expire}
            onSignInAgain={session.signInAgain}
            onSignOut={() => void session.signOut()}
            canaryAsked={canaryAsked}
            onCanaryOpened={onCanaryOpened}
          />
        </SignInHoldContext>
        {services.challenge instanceof TurnstileChallenge ? (
          <SecurityCheckHost
            challenge={services.challenge}
            locale={locale}
            body={getMessages(locale).taskCheckBody}
          />
        ) : null}
      </DraftsProvider>
    );
  }
  return (
    <LoginScreen
      auth={services.auth}
      challenge={services.challenge}
      providers={services.providers}
      missingConfig={services.missingConfig}
      notice={notice}
      keptData={services.keptData}
      locale={locale}
    />
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});
