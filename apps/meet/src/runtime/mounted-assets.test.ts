import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { MEET_ASSET_PREFIXES, mirrorMountedAssets } from './mounted-assets';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

function build(environment: string, withAssets = true) {
  const root = mkdtempSync(join(tmpdir(), 'meet-mounted-assets-'));
  roots.push(root);
  // Vite keeps outDir relative to the project root, not the process cwd.
  const outDir = join(root, 'dist/client');
  mkdirSync(join(outDir, 'assets'), { recursive: true });
  if (withAssets)
    writeFileSync(join(outDir, 'assets', 'index-abc.js'), 'export{}');
  writeFileSync(join(outDir, 'robots.txt'), 'User-agent: *');
  const plugin = mirrorMountedAssets();
  const hook = plugin.writeBundle as { handler: (this: unknown) => void };
  hook.handler.call({
    environment: {
      name: environment,
      config: { root, build: { outDir: 'dist/client' } },
    },
  });
  return outDir;
}

it('mirrors client assets under the mount so the asset layer serves them', () => {
  const outDir = build('client');
  expect(readFileSync(join(outDir, 'meet/assets/index-abc.js'), 'utf8')).toBe(
    'export{}'
  );
  // Only hashed assets move; documents and public files keep the Worker.
  expect(existsSync(join(outDir, 'meet/robots.txt'))).toBe(false);
});

it('fails the build when there are no client assets to mirror', () => {
  expect(() => build('client', false)).toThrow(/found no client assets/u);
});

it('leaves the server build alone', () => {
  const outDir = build('ssr');
  expect(existsSync(join(outDir, 'meet'))).toBe(false);
});

it('serves both asset prefixes immutable and nosniff', () => {
  const headers = readFileSync(
    new URL('../../public/_headers', import.meta.url),
    'utf8'
  );
  for (const prefix of MEET_ASSET_PREFIXES) {
    const rule = headers
      .split(/\n\s*\n/u)
      .find((block) => block.startsWith(`${prefix}*`));
    expect(rule, prefix).toContain(
      'Cache-Control: public,max-age=31536000,immutable'
    );
    expect(rule, prefix).toContain('X-Content-Type-Options: nosniff');
  }
});
