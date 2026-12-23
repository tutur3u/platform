// Which serving Workers a production round publishes (serving-workers.mjs).
import {
  appConfig,
  liveMountHeld,
  SERVING_WORKERS,
} from './serving-workers-apps.mjs';
import { probe, wait } from './serving-workers-cloudflare.mjs';
import { ownBuildCommit } from './serving-workers-identity.mjs';

/** Apps whose public build is not the production SHA yet, less held mounts. */
export async function plan(
  sha,
  { only, fetchImpl = fetch, sleep = wait, log = console.log } = {}
) {
  const apps = only
    ? [[only, appConfig(only)]]
    : Object.entries(SERVING_WORKERS);
  const stale = [];
  for (const [app, config] of apps) {
    const url = `${config.origins[0]}/api/build-info`;
    const info = await probe(url, null, fetchImpl, sleep).catch(() => null);
    const held = liveMountHeld(app, info, config);
    if (held) log(held);
    else if (ownBuildCommit(info?.body ?? '', config.worker) !== sha)
      stale.push(app);
  }
  return stale;
}
