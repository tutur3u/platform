import { defineConfig } from 'void/config';

// Route-free profiles; Rex attaches the hostname after private smoke.
const profile = process.env.VITE_CMS_NATIVE_PROFILE || 'staging';
if (profile !== 'staging' && profile !== 'production') {
  throw new Error(`Unknown VITE_CMS_NATIVE_PROFILE: ${profile}`);
}
// The upload replaces a Worker's text vars, so the sealed config carries every
// one the Worker reads: the startup guard refuses to start without
// ABUSE_GUARD_FAMILIES, and production reads its public origins and Supabase
// project URL at runtime.
const PRODUCTION_SUPABASE_URL = 'https://nzamlzqfdwaaxdefwraj.supabase.co';
const vars =
  profile === 'production'
    ? {
        TUTURUUU_NOINDEX: '1',
        ABUSE_GUARD_FAMILIES: 'proxy',
        NEXT_PUBLIC_APP_URL: 'https://cms.tuturuuu.com',
        NEXT_PUBLIC_SUPABASE_URL: PRODUCTION_SUPABASE_URL,
        NEXT_PUBLIC_WEB_APP_URL: 'https://tuturuuu.com',
      }
    : { TUTURUUU_NOINDEX: '1', ABUSE_GUARD_FAMILIES: 'proxy' };
export default defineConfig({
  target: 'cloudflare',
  remote: false,
  cloudflare: {
    name:
      profile === 'production' ? 'tuturuuu-cms' : 'tuturuuu-cms-vite-staging',
    main: './cloudflare/worker.ts',
    compatibility_date: '2026-10-12',
    compatibility_flags: ['nodejs_compat', 'global_fetch_strictly_public'],
    workers_dev: false,
    services: [
      {
        binding: 'ABUSE_GUARD',
        service: 'tuturuuu-abuse-guard',
        entrypoint: 'AbuseGuardEntrypoint',
      },
    ],
    preview_urls: false,
    vars,
    assets: {
      binding: 'ASSETS',
      directory: './dist/client',
      not_found_handling: 'none',
      run_worker_first: true,
    },
    observability: { enabled: true, head_sampling_rate: 0.05 },
  },
});
