import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ICON_IDS, type IconId } from '../../shared/theme/icons.ts';
import type { IconPictures } from '../../shared/theme/calls.ts';

/**
 * Changes the icon in the Dock while the app runs. The installed app stays as
 * it was signed, so Finder and the Dock of a closed app show its usual icon.
 */
export type AppIcon = {
  /** Whether this app has every icon without the sign of its channel too. */
  canHideBadge: boolean;
  show(icon: IconId, badge: boolean): void;
  pictures(badge: boolean): IconPictures;
};

/** Each version packs its own pictures with its own sign, and the plain ones. */
export const editionOf = (product: string): string =>
  /\((Nightly|Canary)\)$/.exec(product)?.[1]?.toLowerCase() ?? 'standard';

export function createAppIcon(options: {
  product: string;
  platform: NodeJS.Platform;
  dock: { setIcon(path: string): void } | undefined;
  folder?: URL;
}): AppIcon | null {
  const { dock, platform } = options;
  if (platform !== 'darwin' || !dock) return null;
  const all =
    options.folder ?? new URL('../../../assets/app-icons/', import.meta.url);
  const setIn = (name: string) => {
    const folder = new URL(`${name}/`, all);
    const large = (icon: IconId) =>
      fileURLToPath(new URL(`${icon}.png`, folder));
    const small = (icon: IconId) => new URL(`small/${icon}.png`, folder);
    if (!ICON_IDS.every((id) => existsSync(large(id)) && existsSync(small(id))))
      return null;
    let pictures: IconPictures | null = null;
    return {
      large,
      pictures: () =>
        (pictures ??= ICON_IDS.map((id) => ({
          id,
          picture: `data:image/png;base64,${readFileSync(small(id)).toString('base64')}`,
        }))),
    };
  };
  // Without its own pictures a version must not show those of another.
  const own = setIn(editionOf(options.product));
  if (!own) return null;
  const plain = setIn('plain');
  const setFor = (badge: boolean) => (badge ? own : (plain ?? own));
  // The packed app may have another icon, so the first one is always set.
  let shown: string | null = null;
  return {
    canHideBadge: plain !== null,
    show(icon, badge) {
      const path = setFor(badge).large(icon);
      if (path === shown) return;
      try {
        dock.setIcon(path);
        shown = path;
      } catch {
        console.warn('[look] The icon could not be shown');
      }
    },
    pictures: (badge) => setFor(badge).pictures(),
  };
}
