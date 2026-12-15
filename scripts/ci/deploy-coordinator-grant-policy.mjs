import { SERVING_WORKERS } from './serving-workers-apps.mjs';

const protectedProduction = new Set([
  'upskii',
  'worlds',
  'chat',
  'cms',
  'forms',
  'pay',
  'inventory',
  'coordination',
  'cron-control',
  'devbox-control',
  'meet-realtime',
  'calendar',
  'mail',
  'apps',
  'finance',
  'drive',
  'tasks',
  ...Object.keys(SERVING_WORKERS),
]);

export function requiresGrant({ mode, environment, project }) {
  return (
    mode === 'enforce' &&
    environment === 'production' &&
    protectedProduction.has(project)
  );
}
