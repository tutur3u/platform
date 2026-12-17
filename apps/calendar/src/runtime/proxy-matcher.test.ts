import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { config } from '../proxy';
import { publicAssets as PUBLIC_ASSETS } from './public-assets';
import { proxyMatches as matches } from './proxy-bridge';

const here = path.dirname(fileURLToPath(import.meta.url));

describe('calendar proxy matcher', () => {
  it('names every public media directory', () => {
    const root = path.join(here, '../../public/media');
    const directories = fs
      .readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.parentPath !== root)
      .map((entry) => path.relative(root, entry.parentPath))
      .filter((directory, index, all) => all.indexOf(directory) === index)
      .sort();
    const [literal] = config.matcher;
    expect(
      String(literal)
        .match(/media\/\(\?:\(\?:([^)]+)\)/u)?.[1]
        ?.split('|')
        .sort()
    ).toEqual(directories);
  });

  it('skips the proxy for every shipped image', () => {
    const images = [...PUBLIC_ASSETS].filter((asset) =>
      /\.(?:svg|png|jpg|jpeg|pdf|gif|webp)$/u.test(asset)
    );
    expect(images.length).toBeGreaterThan(0);
    for (const asset of images) expect(matches(asset), asset).toBe(false);
  });

  it('runs the proxy for app routes', () => {
    for (const route of ['/', '/en', '/api/build-info', '/login'])
      expect(matches(route), route).toBe(true);
  });
});
