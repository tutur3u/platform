import { execFile } from 'node:child_process';
import { app, nativeImage } from 'electron';
import type { SharePicture } from '../../shared/share-panel.ts';

/**
 * Electron lists only the windows of the desktop in front. This asks macOS for
 * those of the other desktops and of apps in full screen. It runs outside the
 * app, because Electron has no call for it, and hands the pictures over in
 * memory: none is ever a file.
 */
const SCRIPT = `
ObjC.import('CoreGraphics');
ObjC.import('AppKit');
function run([own]) {
  const all = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(16, 0)));
  return JSON.stringify(all.filter((one) =>
    one.kCGWindowLayer === 0 && one.kCGWindowAlpha > 0 && one.kCGWindowName &&
    !one.kCGWindowIsOnscreen && one.kCGWindowOwnerPID !== Number(own) &&
    one.kCGWindowBounds.Width >= 200 && one.kCGWindowBounds.Height >= 120
  ).slice(0, 24).map((one) => {
    const found = { id: one.kCGWindowNumber, name: one.kCGWindowName, path: '', picture: '' };
    try {
      const owner = $.NSRunningApplication.runningApplicationWithProcessIdentifier(one.kCGWindowOwnerPID);
      found.path = ObjC.unwrap(owner.bundleURL.path) || '';
    } catch {}
    try {
      const image = $.CGWindowListCreateImage($.CGRectNull, 8, one.kCGWindowNumber, 17);
      const data = $.NSBitmapImageRep.alloc.initWithCGImage(image).representationUsingTypeProperties(3, $({}));
      found.picture = ObjC.unwrap(data.base64EncodedStringWithOptions(0)) || '';
    } catch {}
    return found;
  }));
}`;

type Found = { id: number; name: string; path: string; picture: string };

const isFound = (value: unknown): value is Found => {
  if (typeof value !== 'object' || value === null) return false;
  const { id, name, path, picture } = value as Record<string, unknown>;
  return (
    Number.isInteger(id) &&
    [name, path, picture].every((text) => typeof text === 'string')
  );
};

/** Asks macOS. A test answers in its place. */
export const macOS = {
  windows: (): Promise<string> =>
    new Promise((resolve, reject) => {
      execFile(
        '/usr/bin/osascript',
        ['-l', 'JavaScript', '-e', SCRIPT, String(process.pid)],
        { timeout: 8_000, maxBuffer: 128 * 1024 * 1024 },
        (error, out) => (error ? reject(error) : resolve(out))
      );
    }),
};

const pictureOf = (base64: string, width: number): string => {
  const image = nativeImage.createFromBuffer(Buffer.from(base64, 'base64'));
  if (image.isEmpty()) return '';
  const small = image.getSize().width > width ? image.resize({ width }) : image;
  return `data:image/jpeg;base64,${small.toJPEG(75).toString('base64')}`;
};

const iconOf = async (path: string): Promise<string> => {
  try {
    return path ? (await app.getFileIcon(path)).toDataURL() : '';
  } catch {
    return '';
  }
};

/** Without them the panel still has the windows of the desktop in front. */
export async function windowsElsewhere(width: number): Promise<SharePicture[]> {
  try {
    const found: unknown = JSON.parse(await macOS.windows());
    return await Promise.all(
      (Array.isArray(found) ? found : []).filter(isFound).map(async (one) => ({
        id: `window:${one.id}:0`,
        kind: 'elsewhere' as const,
        name: one.name,
        icon: await iconOf(one.path),
        picture: pictureOf(one.picture, width),
      }))
    );
  } catch (error) {
    // Its message would hold the whole script.
    console.info('[screen] No windows of other desktops:', typeof error);
    return [];
  }
}
