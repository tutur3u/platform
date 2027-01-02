import { AuthClient, type SupportedStorage } from '@supabase/auth-js';
import Constants from 'expo-constants';
import { getLocales } from 'expo-localization';
import { AppState, Platform, Settings } from 'react-native';
import { TuturuuuAuthService } from './auth/auth-service';
import { forgetEarlierInstall, type InstallMarker } from './auth/first-launch';
import { nativeProviderSignIn } from './auth/native-provider-sign-in';
import { ProviderAvailability } from './auth/provider-availability';
import { providerFetch } from './auth/provider-fetch';
import { NativeProviderIdentity } from './auth/provider-identity';
import { revokeSession } from './auth/revoke-session';
import { secureSessionStorage } from './auth/secure-session-storage';
import {
  disabledSecurityChallenge,
  TurnstileChallenge,
} from './auth/security-check';
import { SupabaseSessionBackend } from './auth/session-backend';
import { SessionStorage } from './auth/session-storage';
import {
  isTurnstileConfigured,
  missingForRelease,
  pictureHosts,
  readEnv,
} from './config/env';
import type { ConnectedServices } from './connected/ConnectedApp';
import { AccountApi } from './data/account-api';
import { appearanceFile } from './data/appearance-file';
import { KeptAdds } from './data/kept-adds';
import {
  HABIT_ENTRIES_KEY,
  keptAddsEntry,
  keptAddsStorage,
} from './data/kept-adds-storage';
import { KeptEntries } from './data/kept-entries';
import { boundedFetch, type Fetch } from './data/request';
import { smallFile } from './data/small-file';
import { TaskApi } from './data/task-api';
import { homePreferences } from './features/dashboard/homePreferences';
import type { ServerAccess } from './data/workspace-access';
import type { Locale } from './l10n';
import { hideAmountsInBackground } from './state/amounts-visibility';
import { AppSession } from './state/app-session';
import { AppearanceStore } from './state/appearance-store';
import { LastWorkspace } from './state/last-workspace';

/** Its own entry; the Flutter app's sessions are neither read nor removed. */
const STORAGE_KEY = 'tuturuuu-rn-session';

/** iOS deletes these settings with the app, unlike the keychain. */
const installed = (name: string): InstallMarker => ({
  isSet: () => Boolean(Settings.get(name)),
  set: () => Settings.set({ [name]: 1 }),
  clear: () => Settings.set({ [name]: 0 }),
});

/** Nothing that an earlier installation left in the keychain is ever read. */
const ofThisInstall = (device: SupportedStorage, name: string) =>
  Platform.OS === 'ios'
    ? forgetEarlierInstall(device, installed(name))
    : device;

const platformFetch: Fetch = (url, init) => fetch(url, init);

/** Builds the app's services and starts restoring the stored session. */
export function createServices(): ConnectedServices {
  const isRelease = !__DEV__;
  const config = Constants.expoConfig;
  const env = readEnv(config?.extra, isRelease);
  const locale: Locale = getLocales()[0]?.languageCode === 'vi' ? 'vi' : 'en';

  const storage = new SessionStorage(
    ofThisInstall(secureSessionStorage, 'tuturuuuRnInstalled')
  );
  const authUrl = `${env.supabaseUrl || 'https://invalid.localhost'}/auth/v1`;
  const client = new AuthClient({
    url: authUrl,
    headers: { apikey: env.supabasePublishableKey },
    storage,
    storageKey: STORAGE_KEY,
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
    fetch: boundedFetch(providerFetch(authUrl, platformFetch)),
  });
  const identity = new NativeProviderIdentity(nativeProviderSignIn(), {
    ios: env.googleIosClientId,
    web: env.googleWebClientId,
  });
  const providers = new ProviderAvailability({
    supported: identity.providers,
    apiBase: env.apiBaseUrl,
    platform: Platform.OS === 'ios' ? 'ios' : 'android',
    fetch: platformFetch,
  });
  // Timers stop in the background, so refresh only while the app is active.
  AppState.addEventListener('change', (state) => {
    if (state === 'active') {
      void client.startAutoRefresh();
      providers.resume();
    } else void client.stopAutoRefresh();
  });
  hideAmountsInBackground();

  const auth = new TuturuuuAuthService({
    session: new SupabaseSessionBackend(client, storage, STORAGE_KEY),
    revoke: revokeSession(authUrl, env.supabasePublishableKey, platformFetch),
    apiBase: env.apiBaseUrl,
    locale,
    fetch: platformFetch,
    identity,
  });
  const challenge = isTurnstileConfigured(env)
    ? new TurnstileChallenge({
        siteKey: env.turnstileSiteKey,
        baseUrl: env.turnstileBaseUrl,
      })
    : disabledSecurityChallenge;
  const server: ServerAccess = {
    homeLayout: homePreferences,
    apiBase: env.apiBaseUrl,
    tasksBase: env.tasksBaseUrl,
    financeBase: env.financeBaseUrl,
    calendarBase: env.calendarBaseUrl,
    token: () => auth.accessToken(),
    fetch: platformFetch,
    challenge,
    newId: () => globalThis.expo.uuidv4(),
    keptAdds: new KeptAdds(
      keptAddsEntry(ofThisInstall(keptAddsStorage, 'tuturuuuRnKeptAdds'))
    ),
    keptEntries: new KeptEntries(
      keptAddsEntry(
        ofThisInstall(keptAddsStorage, 'tuturuuuRnKeptEntries'),
        HABIT_ENTRIES_KEY
      )
    ),
  };
  const session = new AppSession(
    auth,
    new AccountApi(server),
    new TaskApi(server),
    [server.keptAdds, server.keptEntries],
    new LastWorkspace(smallFile('tuturuuu-rn-last-workspace'))
  );
  void session.start();
  void server.keptAdds.tidy();

  return {
    auth,
    session,
    server,
    providers,
    challenge,
    pictureHosts: pictureHosts(env),
    missingConfig: isRelease ? missingForRelease(env) : [],
    appearance: new AppearanceStore(appearanceFile),
    locale,
    version: {
      name: config?.version ?? '',
      build: String(
        (Platform.OS === 'ios'
          ? config?.ios?.buildNumber
          : config?.android?.versionCode) ?? ''
      ),
    },
  };
}
