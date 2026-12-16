import { cpSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Plugin } from 'vite';

/**
 * Hashed client assets that Cloudflare serves before the Worker runs, at
 * both hosts: `/assets/*` on meet.tuturuuu.com and `/meet/assets/*` through
 * the tuturuuu.com gateway mount, which forwards the mounted path unchanged.
 * Both hold only public, content-hashed, immutable files.
 */
export const MEET_ASSET_PREFIXES = ['/assets/', '/meet/assets/'] as const;

/**
 * Copies the client build's `assets/` directory under `meet/assets/`, so the
 * asset layer finds a mounted request without invoking the Worker. Static
 * Assets answers a path missing from the copy with a 404 and never reaches
 * the Worker, so a missing or empty source fails the build. Uploads
 * deduplicate identical content, so the copy adds paths, not bytes.
 */
export function mirrorMountedAssets(): Plugin {
  return {
    name: 'meet:mirror-mounted-assets',
    apply: 'build',
    // Runs only after a successful write, so a failed build keeps its own error.
    writeBundle: {
      order: 'post',
      handler() {
        if (this.environment?.name !== 'client') return;
        const { root, build } = this.environment.config;
        const outDir = resolve(root, build.outDir);
        const source = join(outDir, 'assets');
        if (!existsSync(source) || readdirSync(source).length === 0)
          throw new Error(
            `meet:mirror-mounted-assets found no client assets in ${source}`
          );
        rmSync(join(outDir, 'meet'), { recursive: true, force: true });
        cpSync(source, join(outDir, 'meet', 'assets'), { recursive: true });
      },
    },
  };
}
