import { SERVING_WORKERS } from './serving-workers-apps.mjs';
import { VINEXT_FAMILIES } from './web-vinext-hosted-provider.mjs';

const satellites = new Set(['chat', 'cms', 'forms', 'inventory', 'pay']);
const wave1 = new Set(['calendar', 'mail', 'apps', 'finance', 'drive']);
const nativeControls = new Set([
  'meet-realtime',
  'cron-control',
  'coordination',
  'devbox-control',
]);

export function releaseTarget(name) {
  if (name?.startsWith('web/')) {
    const family = name.slice('web/'.length);
    if (!VINEXT_FAMILIES.includes(family))
      throw new Error('Unknown Web family');
    return {
      name,
      workspace: 'web',
      family,
      workflow: 'web-vinext-families-publish.yaml',
      inputs: { families: family },
      verifyStep: 'Stage, prove and publish the approved families',
    };
  }
  if (name === 'meet') {
    return {
      name,
      workspace: name,
      workflow: 'meet-cloudflare.yaml',
      inputs: {},
      verifyStep: 'Verify canonical frontend build identity',
    };
  }
  if (satellites.has(name) || Object.hasOwn(SERVING_WORKERS, name ?? '')) {
    return {
      name,
      workspace: name,
      workflow: satellites.has(name)
        ? 'satellite-workers-production.yaml'
        : 'serving-workers-production.yaml',
      inputs: { app: name },
      verifyStep: satellites.has(name)
        ? 'Publish and verify'
        : 'Publish or rehearse the sealed Worker',
    };
  }
  if (name === 'tasks') {
    return {
      name,
      workspace: name,
      workflow: 'tasks-cloudflare.yaml',
      inputs: {},
      verifyStep: 'Upload, smoke at zero traffic, then publish and observe',
    };
  }
  if (wave1.has(name)) {
    return {
      name,
      workspace: name,
      workflow: 'wave1-native-production.yaml',
      inputs: { app: name },
      wave1: true,
      verifyStep: 'Read-only post-upload topology verification',
    };
  }
  if (nativeControls.has(name)) {
    return {
      name,
      workspace: name,
      workflow: `${name}-cloudflare.yaml`,
      inputs: {},
      nativeControl: true,
      verifyStep:
        name === 'meet-realtime'
          ? 'Verify authenticated realtime and SFU behavior'
          : 'Verify the exact Worker version at 100 percent',
    };
  }
  throw new Error(
    'No approved CI publisher for this app. Web targets use web/<family>.'
  );
}
