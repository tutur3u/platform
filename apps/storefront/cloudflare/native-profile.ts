import profiles from './native-profiles.json' with { type: 'json' };

/**
 * Build-time selector for the native Storefront artifact. Staging is the
 * default; `production` must be requested explicitly. Node-side only
 * (Void/Vite config, runtime fixtures): the Worker never sees the other
 * profile.
 */
export const STOREFRONT_NATIVE_PROFILE_ENV = 'VITE_STOREFRONT_NATIVE_PROFILE';

export type StorefrontNativeProfileName = keyof typeof profiles;

const PUBLISHABLE_KEY_NAME = 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY';
const CI_PUBLISHABLE_PLACEHOLDER = 'sb_publishable_storefront_ci_placeholder';
// The app URLs that a publisher may set to the redirect alias it attaches.
const OWN_APP_URL_NAMES = new Set([
  'NEXT_PUBLIC_APP_URL',
  'NEXT_PUBLIC_STOREFRONT_APP_URL',
]);

export function resolveStorefrontNativeProfile(value: string | undefined) {
  const name = value || 'staging';
  if (name !== 'staging' && name !== 'production') {
    throw new Error(`Unknown ${STOREFRONT_NATIVE_PROFILE_ENV}: ${name}`);
  }
  return { name, ...profiles[name] };
}

function requirePublishableKey(env: Record<string, string | undefined>) {
  const publishable = env[PUBLISHABLE_KEY_NAME];
  if (!publishable || publishable === CI_PUBLISHABLE_PLACEHOLDER) {
    throw new Error(
      `The production Storefront profile requires a real ${PUBLISHABLE_KEY_NAME}`
    );
  }
  return publishable;
}

/**
 * The plain vars the emitted Worker binds. Production adds the publishable
 * key from the build environment: the proxies read it at request time to
 * refresh a Supabase session, and the copy inlined into the browser bundle is
 * not visible to them.
 */
export function storefrontWorkerVars(
  env: Record<string, string | undefined>
): Record<string, string> {
  const profile = resolveStorefrontNativeProfile(
    env[STOREFRONT_NATIVE_PROFILE_ENV]
  );
  return profile.name === 'production'
    ? { ...profile.vars, [PUBLISHABLE_KEY_NAME]: requirePublishableKey(env) }
    : profile.vars;
}

/**
 * Pins the browser bundle's public values to the selected profile before the
 * bridge preset inlines `NEXT_PUBLIC_*`: unset values are filled from the
 * profile, a redirect-alias origin given as the app URL (the publisher passes
 * the host it attaches) becomes the canonical origin, and any other
 * conflicting shell value fails the build.
 */
export function applyStorefrontNativeProfileEnv(
  env: Record<string, string | undefined>
) {
  const profile = resolveStorefrontNativeProfile(
    env[STOREFRONT_NATIVE_PROFILE_ENV]
  );
  // Only the production profile pins public values and has redirect aliases.
  if (!('aliasHosts' in profile)) return profile;
  const aliasOrigins = new Set(
    profile.aliasHosts.map((host) => `https://${host}`)
  );
  for (const [key, value] of Object.entries(profile.vars)) {
    if (!key.startsWith('NEXT_PUBLIC_')) continue;
    const current = env[key];
    if (
      current &&
      current !== value &&
      !(OWN_APP_URL_NAMES.has(key) && aliasOrigins.has(current))
    ) {
      throw new Error(
        `${key} conflicts with the ${profile.name} Storefront native profile`
      );
    }
    env[key] = value;
  }
  requirePublishableKey(env);
  return profile;
}
