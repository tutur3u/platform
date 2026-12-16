import { defineConfig } from 'void/config';
import { cmsRendererDeploymentProfile } from './cloudflare/deployment-profile';

const profile = cmsRendererDeploymentProfile(
  process.env.VITE_CMS_RENDERER_NATIVE_PROFILE
);

// Public tenant sites are attached per verified custom domain by the release
// operator; cms-renderer.tuturuuu.com serves only /api/build-info and never
// mounts on tuturuuu.com.
export default defineConfig({
  target: 'cloudflare',
  remote: false,
  cloudflare: {
    name: profile.name,
    main: './cloudflare/worker.ts',
    compatibility_date: '2026-10-12',
    compatibility_flags: ['nodejs_compat', 'global_fetch_strictly_public'],
    workers_dev: false,
    preview_urls: false,
    ratelimits: [
      {
        name: 'CMS_PURGE_RATE_LIMITER',
        namespace_id: '7410004',
        simple: { limit: 30, period: 60 },
      },
    ],
    assets: {
      binding: 'ASSETS',
      directory: './dist/client',
      not_found_handling: 'none',
      run_worker_first: true,
    },
    observability: { enabled: true, head_sampling_rate: 0.05 },
  },
});
