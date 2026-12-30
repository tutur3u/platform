import { StatusBar } from 'expo-status-bar';
import React, { useSyncExternalStore } from 'react';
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
import { PictureHosts, ThemeProvider, useTheme } from '../ui';
import { LoginScreen } from './LoginScreen';
import { SecurityCheckHost } from './SecurityCheckHost';
import { type ConnectedFeature, connectedFeatures } from './shell/features';
import { Shell } from './shell/Shell';

export interface ConnectedServices {
  readonly auth: AuthService;
  readonly session: AppSession;
  readonly server: ServerAccess;
  readonly challenge: SecurityChallenge;
  readonly providers: ProviderAvailability;
  readonly pictureHosts: readonly string[];
  readonly missingConfig: readonly string[];
  readonly keptData: boolean;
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
  const dark = useColorScheme() === 'dark';
  return (
    <SafeAreaProvider>
      <ThemeProvider mode={dark ? 'dark' : 'light'}>
        <StatusBar style={dark ? 'light' : 'dark'} />
        <PictureHosts value={services.pictureHosts}>
          <Root services={services} features={features} />
        </PictureHosts>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

function Root({
  services,
  features,
}: {
  readonly services: ConnectedServices;
  readonly features: readonly ConnectedFeature[];
}) {
  const theme = useTheme();
  const { session, locale } = services;
  const { ready, user, controller, notice } = useSyncExternalStore(
    session.subscribe,
    session.getSnapshot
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
      <>
        <Shell
          key={user.id}
          user={user}
          controller={controller}
          server={services.server}
          features={features}
          keptData={services.keptData}
          version={services.version}
          locale={locale}
          onSessionEnded={session.expire}
          onSignOut={() => void session.signOut()}
        />
        {services.challenge instanceof TurnstileChallenge ? (
          <SecurityCheckHost
            challenge={services.challenge}
            locale={locale}
            body={getMessages(locale).taskCheckBody}
          />
        ) : null}
      </>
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
