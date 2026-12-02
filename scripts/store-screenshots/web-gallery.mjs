// Web gallery derivatives for /roadmap: small WebP copies of the composed
// screenshots of one device per platform, in English under `web/` and in
// every other locale under `web/<locale>/`, plus a manifest with each file's
// pixel size. The listing's `gallery` chooses the screens; without one, the
// first screenshots are used.
import fs from 'node:fs';
import path from 'node:path';
import { loadMetadata } from './captions.mjs';
import { SCREENSHOT_ROOT, WEB_GALLERY, webGalleryPath } from './specs.mjs';

const QUALITIES = [0.86, 0.8, 0.74, 0.68, 0.6, 0.52, 0.44];

// Scales the image to the long-edge cap and lowers quality until the file
// fits the byte cap. Runs in the page, where Chromium encodes WebP.
async function encodeInPage({ src, maxEdge, maxBytes, qualities }) {
  const img = new Image();
  img.src = src;
  await img.decode();
  const scale = Math.min(
    1,
    maxEdge / Math.max(img.naturalWidth, img.naturalHeight)
  );
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(img.naturalWidth * scale);
  canvas.height = Math.round(img.naturalHeight * scale);
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  for (const quality of qualities) {
    const blob = await new Promise((resolve) =>
      canvas.toBlob(resolve, 'image/webp', quality)
    );
    if (blob.type !== 'image/webp')
      throw new Error('This browser cannot encode WebP');
    if (blob.size <= maxBytes) {
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let binary = '';
      for (let i = 0; i < bytes.length; i += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      }
      return {
        base64: btoa(binary),
        width: canvas.width,
        height: canvas.height,
        quality,
      };
    }
  }
  throw new Error(`Cannot fit ${maxBytes} bytes`);
}

const SHOT_NAME = /^\d{2}-([a-z][a-z0-9-]*)\.(jpg|png)$/;

/**
 * The `[source, webp]` file name pairs for one platform: the listing's
 * gallery entries mapped to the EN screenshot with the same screen id.
 */
export function gallerySources(shotNames, gallery) {
  const shots = shotNames.filter((name) => SHOT_NAME.test(name)).sort();
  if (!Array.isArray(gallery) || gallery.length === 0) {
    return shots
      .slice(0, WEB_GALLERY.maxPerPlatform)
      .map((name) => [name, name.replace(/\.(jpg|png)$/, '.webp')]);
  }
  return gallery.slice(0, WEB_GALLERY.maxPerPlatform).map((item) => {
    const webName = path.basename(item.file);
    const id = webName.replace(/^\d{2}-/, '').replace(/\.webp$/, '');
    const source = shots.find((name) => SHOT_NAME.exec(name)[1] === id);
    if (!source)
      throw new Error(`No screenshot for gallery entry ${item.file}`);
    return [source, webName];
  });
}

/**
 * Writes `<platform>/web/NN-<id>.webp` (English), `<platform>/web/<locale>/`
 * copies for the other locales and `manifest.json`; returns the entries.
 */
export async function writeWebGallery(page, outRoot, metadataDir) {
  const written = {};
  await page.setContent('<!doctype html><html><body></body></html>');
  for (const [platform, device] of Object.entries(WEB_GALLERY.sources)) {
    const sourceDir = (locale) =>
      path.join(outRoot, SCREENSHOT_ROOT, platform, device, locale);
    if (!fs.existsSync(sourceDir(WEB_GALLERY.locale))) continue;
    const sources = gallerySources(
      fs.readdirSync(sourceDir(WEB_GALLERY.locale)),
      metadataDir ? loadMetadata(metadataDir, platform)?.gallery : null
    );
    const webDir = path.join(outRoot, SCREENSHOT_ROOT, platform, 'web');
    fs.rmSync(webDir, { recursive: true, force: true });
    const byLocale = {};
    for (const locale of WEB_GALLERY.locales) {
      if (!fs.existsSync(sourceDir(locale))) continue;
      const items = [];
      for (const [name, fileName] of sources) {
        const source = path.join(sourceDir(locale), name);
        if (!fs.existsSync(source)) continue;
        const mime = name.endsWith('.png') ? 'image/png' : 'image/jpeg';
        const src = `data:${mime};base64,${fs.readFileSync(source).toString('base64')}`;
        const encoded = await page.evaluate(encodeInPage, {
          src,
          maxEdge: WEB_GALLERY.maxLongEdge,
          maxBytes: WEB_GALLERY.maxBytes,
          qualities: QUALITIES,
        });
        const bytes = Buffer.from(encoded.base64, 'base64');
        const file = webGalleryPath(platform, fileName, locale);
        fs.mkdirSync(path.dirname(path.join(outRoot, file)), {
          recursive: true,
        });
        fs.writeFileSync(path.join(outRoot, file), bytes);
        items.push({
          id: fileName.slice(3, -'.webp'.length),
          file,
          width: encoded.width,
          height: encoded.height,
          bytes: bytes.length,
        });
      }
      byLocale[locale] = { source: `${platform}/${device}/${locale}`, items };
    }
    const { [WEB_GALLERY.locale]: base, ...localized } = byLocale;
    const manifest = {
      ...base,
      ...(Object.keys(localized).length > 0 ? { localized } : {}),
    };
    fs.writeFileSync(
      path.join(webDir, 'manifest.json'),
      `${JSON.stringify(manifest, null, 2)}\n`
    );
    written[platform] = Object.values(byLocale).flatMap((entry) => entry.items);
  }
  return written;
}
