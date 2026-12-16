import { defineConfig } from 'void/config';
import { meetStagingConfig } from './void.staging.config';

const byokEnabled = process.env.AI_BYOK_ENABLED === 'true';

const production = defineConfig({
  target: 'cloudflare',
  inference: {
    bindings: { db: false, kv: false, storage: false, ai: false, email: false },
    scanDirs: [],
    build: 'vp build',
  },
  cloudflare: {
    name: 'tuturuuu-meet',
    account_id: 'e8912e2867beecc673d171907bf09649',
    main: 'cloudflare/worker.ts',
    compatibility_date: '2026-09-06',
    compatibility_flags: [
      'nodejs_compat',
      'global_fetch_strictly_public',
      'enable_request_signal',
    ],
    placement: {
      region: 'aws:ap-southeast-1',
    },
    assets: {
      directory: './dist/client',
      binding: 'ASSETS',
      // Hashed client assets at both hosts skip the Worker and its placement
      // hop. Static Assets answers a missing one with a plain 404; every
      // document, API, auth and session path still runs the Worker first.
      run_worker_first: ['/*', '!/assets/*', '!/meet/assets/*'],
      not_found_handling: 'none',
    },
    services: [
      {
        binding: 'WORKER_SELF_REFERENCE',
        service: 'tuturuuu-meet',
      },
      ...(byokEnabled
        ? [
            {
              binding: 'AI_PROVIDER_BROKER',
              service: 'tuturuuu-workspace-secrets',
              entrypoint: 'MeetSecrets',
            },
          ]
        : []),
      {
        // Meet AI usage limiter, reached over RPC with no public endpoint or
        // shared secret. Unbound or unreachable, the limiter fails closed.
        binding: 'ABUSE_GUARD',
        service: 'tuturuuu-abuse-guard',
        entrypoint: 'AbuseGuardEntrypoint',
      },
    ],
    r2_buckets: [
      {
        binding: 'NEXT_INC_CACHE_R2_BUCKET',
        bucket_name: 'tuturuuu-meet-cache',
      },
    ],
    images: {
      binding: 'IMAGES',
    },
    observability: {
      enabled: true,
      head_sampling_rate: 0.05,
      logs: { enabled: true, invocation_logs: false },
    },
    workers_dev: false,
    preview_urls: false,
    routes: [
      {
        pattern: 'meet.tuturuuu.com',
        custom_domain: true,
      },
    ],
    secrets: {
      required: [
        'MEET_REALTIME_TOKEN_SECRET',
        'NEXT_PUBLIC_SUPABASE_URL',
        'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
        'SUPABASE_SECRET_KEY',
        'GOOGLE_GENERATIVE_AI_API_KEY',
        'MEET_AI_DISABLED_WORKSPACE_IDS',
        'MEET_AI_PROTECTED_WORKSPACE_IDS',
        'TURNSTILE_SECRET_KEY',
      ],
    },
    vars: {
      AI_BYOK_ENABLED: byokEnabled ? 'true' : 'false',
      NEXT_PUBLIC_APP_URL: 'https://meet.tuturuuu.com',
      NEXT_PUBLIC_WEB_APP_URL: 'https://tuturuuu.com',
      MEET_REALTIME_URL: 'wss://meet-realtime.tuturuuu.com/realtime',
      PARLEY_APP_URL: 'https://parley.tuturuuu.com',
      // Public site key of the production guest-join Turnstile widget; its
      // root hostname covers both meet.tuturuuu.com and tuturuuu.com/meet.
      NEXT_PUBLIC_TURNSTILE_SITE_KEY: '0x4AAAAAACFREAh7hBTozwxB',
      // Meet is mounted at tuturuuu.com/meet; server-built Meet links use it.
      NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS: 'meet',
      MEET_EDUCATION_ENABLED: 'true',
      // Strict classroom participant caps: 100 for staff hosts and Enterprise,
      // 50 for Plus/Pro, 10 for Free.
      MEET_CLASSROOM_LIMITS_ENABLED: 'true',
      // Attendance stays off unless the exact string true. Timer commands are rechecked.
      MEET_CLASS_ATTENDANCE_ENABLED: 'false',
      MEET_CLASS_TIMER_ENABLED: 'true',
      MEET_SAME_ROOM_AUDIO_ENABLED: 'false',
      MEET_SAME_ROOM_AUDIO_STAFF_ONLY: 'true',
      // Event rooms and the Upskii lesson and assessment panels. The
      // NEXT_PUBLIC values are inlined at build time; Web and Meet Realtime
      // carry the matching server flags.
      MEET_EVENT_ROOMS_ENABLED: 'false',
      MEET_MIRA_ATTENDEE_ENABLED: 'false',
      MEET_ROOM_VOICE_ENABLED: process.env.MEET_ROOM_VOICE_ENABLED ?? 'true',
      NEXT_PUBLIC_MEET_UPSKII_NATIVE_ENABLED: 'true',
      NEXT_PUBLIC_MEET_UPSKII_LIVE_ENABLED: 'true',
      // A contained release applies the operator stop.
      MEET_AI_DISABLED: 'false',
      // The API proxy guard and the Meet AI usage limiter (transcript chunks
      // and notes) reach their stores over the ABUSE_GUARD binding. The
      // limiter fails closed unless `meet` is assigned here. `password` keeps
      // its own store path until it is moved deliberately.
      ABUSE_GUARD_FAMILIES: 'proxy,meet',
    },
    durable_objects: {
      bindings: [
        {
          name: 'MEET_LIVE',
          class_name: 'MeetLiveDurableObject',
        },
        {
          name: 'MEET_ROOM_VOICE',
          class_name: 'MeetRoomVoiceDurableObject',
        },
      ],
    },
    migrations: [
      {
        tag: 'meet-live-v1',
        new_sqlite_classes: ['MeetLiveDurableObject'],
      },
      {
        tag: 'meet-room-voice-v1',
        new_sqlite_classes: ['MeetRoomVoiceDurableObject'],
      },
    ],
  },
});

export default process.env.MEET_DEPLOYMENT_PROFILE === 'staging'
  ? meetStagingConfig()
  : production;
