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
import { getMessages, type Locale } from '../l10n';
import type { AppSession } from '../state/app-session';
import { ThemeProvider, useTheme } from '../ui';
import { HomeScreen } from './HomeScreen';
import { LoginScreen } from './LoginScreen';
import { SecurityCheckHost } from './SecurityCheckHost';

export interface ConnectedServices {
  readonly auth: AuthService;
  readonly session: AppSession;
  readonly challenge: SecurityChallenge;
  readonly providers: ProviderAvailability;
  readonly missingConfig: readonly string[];
  readonly keptData: boolean;
  readonly locale: Locale;
  readonly version: { readonly name: string; readonly build: string };
}

export function ConnectedApp({
  services,
}: {
  readonly services: ConnectedServices;
}) {
  const dark = useColorScheme() === 'dark';
  return (
    <SafeAreaProvider>
      <ThemeProvider mode={dark ? 'dark' : 'light'}>
        <StatusBar style={dark ? 'light' : 'dark'} />
        <Root services={services} />
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

function Root({ services }: { readonly services: ConnectedServices }) {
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
        <HomeScreen
          key={user.id}
          user={user}
          controller={controller}
          keptData={services.keptData}
          version={services.version}
          locale={locale}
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
