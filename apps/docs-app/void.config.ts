import { defineConfig } from 'void/config';
import { docsAppDeploymentProfile } from './cloudflare/profile';

const profile = docsAppDeploymentProfile(
  process.env.VITE_DOCS_APP_NATIVE_PROFILE
);

export default defineConfig({
  target: 'cloudflare',
  remote: false,
  cloudflare: {
    name: profile.worker,
    main: './cloudflare/worker.ts',
    compatibility_date: '2026-10-12',
    compatibility_flags: ['nodejs_compat', 'global_fetch_strictly_public'],
    workers_dev: false,
    preview_urls: false,
    vars: { TUTURUUU_NOINDEX: '1' },
    assets: {
      binding: 'ASSETS',
      directory: './dist/client',
      not_found_handling: 'none',
      run_worker_first: true,
    },
    observability: { enabled: true, head_sampling_rate: 0.05 },
  },
});
