import { AuthClient } from '@supabase/auth-js';
import Constants from 'expo-constants';
import { getLocales } from 'expo-localization';
import { AppState, Platform, Settings } from 'react-native';
import { TuturuuuAuthService } from './auth/auth-service';
import { forgetEarlierInstall, type InstallMarker } from './auth/first-launch';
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
  readEnv,
} from './config/env';
import { ParentApi, type Server } from './data/parent-api';
import { boundedFetch, type Fetch } from './data/request';
import { resolveLanguage, translator } from './l10n/strings';
import { createPush } from './push/device-push';
import { AppSession } from './state/app-session';
import type { AppServices } from './ui/app';
import { stagingStore } from './ui/preferences';

const STORAGE_KEY = 'easy-parent-session';

/** iOS deletes these settings with the app, unlike the keychain. */
const installed: InstallMarker = {
  isSet: () => Boolean(Settings.get('easyParentInstalled')),
  set: () => Settings.set({ easyParentInstalled: 1 }),
  clear: () => Settings.set({ easyParentInstalled: 0 }),
};

const platformFetch: Fetch = (url, init) => fetch(url, init);

/** Builds the app's services and starts restoring the stored session. */
export function createServices(): AppServices {
  const isRelease = !__DEV__;
  const env = readEnv(Constants.expoConfig?.extra, isRelease);
  const missingConfig = isRelease ? missingForRelease(env) : [];
  const language = resolveLanguage(getLocales());

  const storage = new SessionStorage(
    Platform.OS === 'ios'
      ? forgetEarlierInstall(secureSessionStorage, installed)
      : secureSessionStorage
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
    fetch: boundedFetch(platformFetch),
  });
  // Timers stop in the background, so refresh only while the app is active.
  AppState.addEventListener('change', (state) => {
    if (state === 'active') void client.startAutoRefresh();
    else void client.stopAutoRefresh();
  });

  const auth = new TuturuuuAuthService({
    session: new SupabaseSessionBackend(client, storage, STORAGE_KEY),
    revoke: revokeSession(authUrl, env.supabasePublishableKey, platformFetch),
    apiBase: env.apiBaseUrl,
    locale: language,
    platform: Platform.OS === 'ios' ? 'ios' : 'android',
    fetch: platformFetch,
  });
  const parentApi = (server: Server) =>
    new ParentApi({
      apiBase: env.apiBaseUrl,
      token: () => auth.accessToken(),
      fetch: platformFetch,
      server,
    });
  const api = parentApi('production');
  const session = new AppSession(
    auth,
    api,
    createPush(env.pushEnabled, translator(language)('notifications')),
    {
      ...stagingStore,
      list: () => api.servers(),
      staging: parentApi('staging'),
    }
  );
  void session.start();

  return {
    auth,
    session,
    missingConfig,
    challenge: isTurnstileConfigured(env)
      ? new TurnstileChallenge({
          siteKey: env.turnstileSiteKey,
          baseUrl: env.turnstileBaseUrl,
        })
      : disabledSecurityChallenge,
  };
}
