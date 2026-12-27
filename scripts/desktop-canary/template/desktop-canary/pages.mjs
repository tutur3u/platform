import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * Apps whose pages wait, because their entries need a newer planner. An older
 * app could no longer open it, so somebody has to try that first with a copy.
 */
export const WAITING_PAGES = ['finance', 'track', 'inventory'];

/** Stops if the source has a page that a private version may not have yet. */
export async function assertPages(folder) {
  const app = join(folder, 'apps/desktop/app');
  const load = (path) => import(pathToFileURL(join(app, path)).href);
  const { APP_PAGES } = await load('pages/src/ui/app/pages.ts');
  const { isListed } = await load('src/shared/apps/apart.ts');
  if (!Array.isArray(APP_PAGES) || !APP_PAGES.length)
    throw new Error('The source does not say which pages it has');
  const early = APP_PAGES.map((page) => page.app).filter(
    (name) => WAITING_PAGES.includes(name) || !isListed(name)
  );
  if (early.length)
    throw new Error(`These pages may not be in this app yet: ${early.join()}`);
}
