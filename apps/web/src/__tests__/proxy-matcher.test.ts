import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Read the matcher from source so this guard does not load the proxy's
// runtime dependencies. Next statically analyses the inline literal.
const proxySource = fs.readFileSync(
  path.join(path.dirname(fileURLToPath(import.meta.url)), '../proxy.ts'),
  'utf8'
);
const configSource = proxySource.slice(
  proxySource.indexOf('export const config')
);
const matcherLiteral = configSource.match(/'(\/\(\(\?!.*)'/)?.[1];
const matcher = new RegExp(`^${matcherLiteral?.replaceAll('\\\\', '\\')}$`);

describe('web proxy matcher', () => {
  it('keeps the matcher inline for Next static analysis', () => {
    expect(matcherLiteral).toBeDefined();
  });

  it('skips real static assets', () => {
    for (const path of [
      '/_next/static/chunks/app.js',
      '/_next/image',
      '/favicon.ico',
      '/robots.txt',
      '/manifest.webmanifest',
      '/sw.js',
      '/sw.js.map',
      '/serwist/sw.js',
      '/serwist/sw.js.map',
      '/.well-known/assetlinks.json',
      '/cover.png',
      '/logo.svg',
      '/media/background/wallpaper.jpg',
      '/media/sounds/notify.mp3',
      '/media/field-guide/latin.8a5b5841729c.woff2',
      '/media/field-guide/vietnamese.58a2faf88435.woff2',
      '/media/field-guide/nunitolatin.3bfcede0ac30.woff2',
      '/media/field-guide/nunitovi.992f55caad78.woff2',
      '/screenshots/desktop.jpg',
      '/media/github-mark.png',
    ]) {
      expect(matcher.test(path), path).toBe(false);
    }
  });

  it.each(['woff', 'woff2', 'ico', 'avif'])(
    'skips .%s files only at the root and under public asset directories',
    (extension) => {
      for (const prefix of ['', '/media', '/media/branding', '/screenshots']) {
        const path = `${prefix}/sample.${extension}`;
        expect(matcher.test(path), path).toBe(false);
      }

      for (const path of [
        `/api/x.${extension}`,
        `/en/dashboard.${extension}`,
        `/vi/media/logo.${extension}`,
        `/auth/callback.${extension}`,
        `/personal/media/logo.${extension}`,
        `/00000000-0000-4000-8000-000000000001/media/logo.${extension}`,
        `/media-team/logo.${extension}`,
        `/media/logo.${extension}/edit`,
        `/media/logo.${extension}.html`,
      ]) {
        expect(matcher.test(path), path).toBe(true);
      }
    }
  );

  it('covers every public media directory', () => {
    const root = path.join(
      path.dirname(fileURLToPath(import.meta.url)),
      '../../public/media'
    );
    const directories = fs
      .readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.parentPath !== root)
      .map((entry) => path.relative(root, entry.parentPath))
      .filter((directory, index, all) => all.indexOf(directory) === index)
      .sort();

    expect(
      matcherLiteral
        ?.match(/media\/\(\?:\(\?:([^)]+)\)/)?.[1]
        ?.split('|')
        .sort()
    ).toEqual(directories);
  });

  it('never lets an asset-like suffix skip protected or API paths', () => {
    for (const path of [
      '/home/new',
      '/login',
      '/vi/login',
      '/media',
      '/media/settings',
      '/screenshots/index.html',
      '/vi/personal/tasks/stage-smoke-probe.png',
      '/personal/tasks/probe.webp',
      '/en/internal/settings/report.pdf',
      '/api/v1/storage/download/ws/file.png',
      '/vi/partners/opengraph-image.png',
      '/vi/personal/tasks',
      '/_nextfoo',
      '/monitoring-ws/tasks',
      '/serwist-ws/tasks',
    ]) {
      expect(matcher.test(path), path).toBe(true);
    }
  });
});
