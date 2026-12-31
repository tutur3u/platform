import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ICON_IDS, type IconId, packedIcon } from '../../shared/theme/icons.ts';
import type { IconPictures } from '../../shared/theme/calls.ts';

/**
 * Changes the icon in the Dock while the app runs. The installed app stays as
 * it was signed, so Finder and the Dock of a closed app show its packed icon.
 */
export type AppIcon = {
  /** The icon of the closed app. */
  packed: IconId;
  /** Whether this app has every icon without the sign of its channel too. */
  canHideBadge: boolean;
  show(icon: IconId, badge: boolean): void;
  pictures(badge: boolean): IconPictures;
};

/**
 * Each version packs its own pictures with its own sign, and the plain ones.
 * Dev and the Sandbox have no sign of their own, so they use the plain ones.
 */
export const editionOf = (product: string): string =>
  /\((Dev|Dev Peer)\)$/.test(product)
    ? 'plain'
    : (/\((Nightly|Canary|Sandbox)(?: Preview)?\)$/
        .exec(product)?.[1]
        ?.toLowerCase() ?? 'standard');

export function createAppIcon<Picture extends object = never>(options: {
  product: string;
  platform: NodeJS.Platform;
  /** Null gives the Dock the packed icon again. */
  dock: { setIcon(icon: string | Picture | null): void } | undefined;
  /**
   * The packed icon as macOS draws it now. The Dock keeps the picture of an
   * older build for an app that stays in it, so an update that brings another
   * icon would not be seen. The app hands the Dock this picture instead.
   */
  drawn?: () => Promise<Picture | null>;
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
  const edition = editionOf(options.product);
  const hasSign = edition !== 'plain' && edition !== 'sandbox';
  const own = setIn(hasSign ? edition : 'plain');
  if (!own) return null;
  // Without a sign of its own there is none to hide.
  const plain = hasSign ? setIn('plain') : null;
  const setFor = (badge: boolean) => (badge ? own : (plain ?? own));
  const packed = packedIcon(edition);
  // macOS gives a packed icon its own corners and edge, and shows a picture
  // from here as it is. So the packed one never comes from here.
  const usual = (plain ?? own).large(packed);
  let shown: string | null = null;
  const giveDrawn = async () => {
    try {
      const picture = await options.drawn?.();
      // Somebody can choose another icon while macOS draws.
      if (picture && shown === null) dock.setIcon(picture);
    } catch {
      console.warn('[look] The packed icon could not be drawn');
    }
  };
  let isFirst = true;
  return {
    packed,
    canHideBadge: plain !== null,
    show(icon, badge) {
      const chosen = setFor(badge).large(icon);
      const path = chosen === usual ? null : chosen;
      if (path === shown && !isFirst) return;
      isFirst = false;
      try {
        // Nothing covers the packed icon at the start.
        if (path !== shown) dock.setIcon(path);
        shown = path;
      } catch {
        console.warn('[look] The icon could not be shown');
      }
      if (shown === null) void giveDrawn();
    },
    pictures: (badge) => setFor(badge).pictures(),
  };
}
