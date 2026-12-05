// Gate staff documents before the shared bridge dispatches.
import { defineConfig } from 'void/config';
import {
  deploymentProfile,
  STAFF_GUARD_SERVICE,
} from './cloudflare/deployment-profile.mjs';

const profile = deploymentProfile(process.env.VITE_PLAYGROUND_NATIVE_PROFILE);

// Production uploads stay route-free until Rex accepts and attaches the domain.
export default defineConfig({
  target: 'cloudflare',
  remote: false,
  cloudflare: {
    name: profile.name,
    main: './cloudflare/public-worker.ts',
    compatibility_date: '2026-10-12',
    compatibility_flags: ['nodejs_compat', 'global_fetch_strictly_public'],
    workers_dev: false,
    preview_urls: false,
    vars: profile.vars,
    services: [{ ...STAFF_GUARD_SERVICE }],
    limits: { cpu_ms: 50 },
    assets: {
      binding: 'ASSETS',
      directory: './dist/client',
      not_found_handling: 'none',
      run_worker_first: true,
    },
    observability: { enabled: true, head_sampling_rate: 0.05 },
  },
});
