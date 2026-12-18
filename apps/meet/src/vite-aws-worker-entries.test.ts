// @vitest-environment node
import { fileURLToPath } from 'node:url';
import { loadConfigFromFile, type Plugin, type PluginOption } from 'vite';
import { expect, it } from 'vitest';

async function flatten(options: PluginOption[]): Promise<Plugin[]> {
  const plugins: Plugin[] = [];
  for (const option of await Promise.all(options)) {
    if (Array.isArray(option)) plugins.push(...(await flatten(option)));
    else if (option) plugins.push(option as Plugin);
  }
  return plugins;
}

// Without the Worker entries the S3 client throws while it is constructed, so
// files shared in a call and recordings can neither be saved nor opened in a
// workspace whose Drive files are on R2.
// Loading the build config takes several seconds on a busy machine.
it('builds the Worker with the AWS SDK Worker entries', async () => {
  // Loaded at run time: a static import adds the config's Bun globals to the
  // app's type program.
  const loaded = await loadConfigFromFile(
    { command: 'build', mode: 'production' },
    fileURLToPath(new URL('../vite.config.ts', import.meta.url))
  );
  const names = (await flatten(loaded?.config.plugins ?? [])).map(
    ({ name }) => name
  );

  expect(names).toContain('tuturuuu-start-bridge:aws-sdk-worker-entries');
}, 60_000);
