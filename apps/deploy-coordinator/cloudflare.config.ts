import { bindings, defineConfig, exports } from 'cf/config';

// Deployment authority for GitHub Actions publishes. One SQLite Durable Object
// per catalog project environment serializes publishes and verifies recovery with
// a read-only provider credential. Its only public address is the deploy.tuturuuu.com
// custom domain; workers.dev and preview URLs stay off.
export default defineConfig({
  accountId: 'e8912e2867beecc673d171907bf09649',
  worker: {
    name: 'tuturuuu-deploy-coordinator',
    compatibilityDate: '2026-09-28',
    entrypoint: 'src/worker.ts',
    workersDev: false,
    previewUrls: false,
    domains: ['deploy.tuturuuu.com'],
    observability: {
      enabled: true,
      headSamplingRate: 0.05,
      logs: { enabled: true, headSamplingRate: 0.05, invocationLogs: true },
    },
    env: {
      // Global stop fence: anything other than 'true' rejects CI mutations.
      DEPLOY_COORDINATOR_ENABLED: bindings.text('true'),
      // Main-branch CI registration (ci:main): anything other than 'true'
      // answers 503 before the object is reached.
      DEPLOY_COORDINATOR_CI_ENABLED: bindings.text('false'),
      // Main-follow continuous rollout kill switch: on (USER, 19 Dec 2026).
      // Set it to 'false' and republish to stop the driver at the Worker.
      DEPLOY_COORDINATOR_MAIN_FOLLOW_ENABLED: bindings.text('true'),
      DEPLOY_COORDINATOR_UPSKII_ENABLED: bindings.text('false'),
      DEPLOY_COORDINATOR_OIDC_AUDIENCE: bindings.text(
        'tuturuuu-deploy-coordinator'
      ),
      // Immutable GitHub id of tutur3u/platform; survives renames and transfers.
      DEPLOY_COORDINATOR_REPOSITORY_ID: bindings.text('536896722'),
      DEPLOY_COORDINATOR_OPERATOR_TOKEN: bindings.secret(),
      DEPLOY_COORDINATOR_SATELLITE_CF_ACCOUNT_ID: bindings.text(
        'e8912e2867beecc673d171907bf09649'
      ),
      DEPLOY_COORDINATOR_SATELLITE_CF_READ_TOKEN: bindings.secret(),
      DEPLOY_COORDINATOR_SHORTENER_CF_READ_TOKEN: bindings.secret(),
      DEPLOY_ENVIRONMENTS: bindings.durableObject({
        worker: 'tuturuuu-deploy-coordinator',
        exportName: 'DeployEnvironment',
      }),
    },
    exports: {
      DeployEnvironment: exports.durableObject({ storage: 'sqlite' }),
    },
  },
});
