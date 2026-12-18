/**
 * The signed-in Wave 4 mounts and the Workers that serve them. The list
 * mirrors `WEB_ACTIVATION_APPS` in scripts/active-app-mounts.mjs and the
 * gateway's `MOUNT_<APP>` services; a root script test fails when they drift.
 * The signer validates shape and allowlist only: the publish verifier reads
 * the live deployments and compares every id.
 */
export const GATEWAY_WORKER = 'tuturuuu-gateway';

export const APP_WORKERS: Readonly<Record<string, string>> = Object.freeze({
  ai: 'tuturuuu-ai',
  chat: 'tuturuuu-chat',
  cms: 'tuturuuu-cms',
  drive: 'tuturuuu-drive',
  forms: 'tuturuuu-forms',
  git: 'tuturuuu-git',
  inventory: 'tuturuuu-inventory',
  storefront: 'tuturuuu-storefront',
  track: 'tuturuuu-track',
  whiteboards: 'tuturuuu-whiteboards',
  wiki: 'tuturuuu-wiki',
});

export function workerForApp(app: unknown): string | null {
  return typeof app === 'string' && Object.hasOwn(APP_WORKERS, app)
    ? (APP_WORKERS[app] ?? null)
    : null;
}
