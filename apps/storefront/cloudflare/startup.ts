import { assertWorkerStartup } from '@tuturuuu/start-bridge/startup';

/** Remote Worker secrets inherited from Cloudflare; never shadowed by plain vars. */
export const PRODUCTION_SECRET_NAMES = [
  'INTERNAL_WEB_API_ORIGIN',
  'SUPABASE_SECRET_KEY',
  'TUTURUUU_APP_COORDINATION_SECRET',
] as const;

/** Names the production Worker must have before it serves anything. */
export const REQUIRED_SECRETS = [
  'INVENTORY_APP_URL',
  // Without it every Supabase session refresh fails, so signed-in visitors
  // would be answered as signed out.
  'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
  ...PRODUCTION_SECRET_NAMES,
] as const;

interface StartupModeCheck {
  dev?: boolean;
  mode?: string;
  nodeEnv?: string;
  profile?: string;
}

/**
 * True only inside the local Vite dev server (`vp dev`), never in any built
 * Worker artifact (where Vite compiles `import.meta.env.DEV` to `false`) or in
 * production/test runs. `startBridgePreset` defaults `process.env.NODE_ENV` to
 * `'production'` when unset, so ordinary `bun run dev` does not require an
 * explicit `NODE_ENV=development` shell override.
 */
export function isLocalViteDev(check: StartupModeCheck): boolean {
  return (
    check.dev === true &&
    check.mode === 'development' &&
    check.nodeEnv !== 'test' &&
    check.profile !== 'production'
  );
}

export function startupRefusal(env: object): Response | null {
  const metaEnv = (
    import.meta as {
      env?: {
        DEV?: boolean;
        MODE?: string;
        VITE_STOREFRONT_NATIVE_PROFILE?: string;
      };
    }
  ).env;
  const localDev = isLocalViteDev({
    dev: metaEnv?.DEV,
    mode: metaEnv?.MODE,
    nodeEnv: process.env.NODE_ENV,
    profile:
      metaEnv?.VITE_STOREFRONT_NATIVE_PROFILE ??
      process.env.VITE_STOREFRONT_NATIVE_PROFILE,
  });
  try {
    assertWorkerStartup({
      profile: localDev ? 'development' : 'production',
      env,
      requiredSecrets: localDev ? [] : REQUIRED_SECRETS,
    });
    return null;
  } catch (error) {
    // The helper's message names the missing secret, never its value.
    console.error(
      `storefront Worker refused to serve: ${(error as Error).message}`
    );
    return new Response('Service misconfigured', {
      status: 503,
      headers: { 'Cache-Control': 'no-store' },
    });
  }
}
