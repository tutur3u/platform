import { defineConfig } from 'void/config';
import { parleyDeploymentProfile } from './cloudflare/profile';

const rawProfile = process.env.VITE_PARLEY_NATIVE_PROFILE ?? 'staging';
const profile = parleyDeploymentProfile(rawProfile);
const production = rawProfile === 'production';

const sharedCompatibilityFlags = [
  'nodejs_compat',
  'global_fetch_strictly_public',
  'enable_request_signal',
];

const sharedVars = {
  TUTURUUU_NOINDEX: '1',
  NEXT_PUBLIC_MEETING_APP: 'parley',
  NEXT_PUBLIC_APP_URL: `https://${profile.host}`,
  NEXT_PUBLIC_WEB_APP_URL: profile.webOrigin,
  MEET_REALTIME_URL: 'wss://meet-realtime.tuturuuu.com/realtime',
  MEET_CLASS_ATTENDANCE_ENABLED: 'false',
  MEET_CLASS_TIMER_ENABLED: 'true',
};

const sharedAssets = {
  binding: 'ASSETS',
  directory: './dist/client',
  not_found_handling: 'none' as const,
  run_worker_first: true,
};

const sharedObservability = { enabled: true, head_sampling_rate: 0.05 };

export default defineConfig(
  production
    ? {
        target: 'cloudflare',
        remote: false,
        cloudflare: {
          name: profile.worker,
          account_id: 'e8912e2867beecc673d171907bf09649',
          main: './cloudflare/worker.ts',
          compatibility_date: '2026-10-12',
          compatibility_flags: sharedCompatibilityFlags,
          placement: { region: 'aws:ap-southeast-1' },
          workers_dev: false,
          preview_urls: false,
          upload_source_maps: false,
          services: [
            {
              binding: 'MEETING_AI_PROVIDER',
              service: 'tuturuuu-meet',
              entrypoint: 'MeetingAIProvider',
            },
          ],
          durable_objects: {
            bindings: [
              {
                name: 'MEET_LIVE',
                class_name: 'MeetLiveDurableObject',
                script_name: 'tuturuuu-meet',
              },
            ],
          },
          secrets: {
            required: [
              'MEET_REALTIME_TOKEN_SECRET',
              'NEXT_PUBLIC_SUPABASE_URL',
              'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
              'SUPABASE_SECRET_KEY',
            ],
          },
          vars: sharedVars,
          assets: sharedAssets,
          observability: sharedObservability,
        },
      }
    : {
        target: 'cloudflare',
        remote: false,
        cloudflare: {
          name: profile.worker,
          main: './cloudflare/worker.ts',
          compatibility_date: '2026-10-12',
          compatibility_flags: sharedCompatibilityFlags,
          workers_dev: false,
          preview_urls: false,
          upload_source_maps: false,
          vars: sharedVars,
          assets: sharedAssets,
          observability: sharedObservability,
        },
      }
);
