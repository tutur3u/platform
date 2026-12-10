import { cloudflare } from '@cloudflare/vite-plugin';
import { defineConfig } from 'vite-plus';

export default defineConfig({
  server: { host: '127.0.0.1', port: 8798 },
  plugins: [
    cloudflare({
      viteEnvironment: { name: 'worker' },
      remoteBindings: false,
      inspectorPort: false,
      persistState: {
        path: process.env.CF_VITE_TEST_PERSIST_PATH ?? '.cloudflare/state',
      },
    }),
  ],
  // The artifact carries no source maps, so no source leaves the build.
  environments: { worker: { build: { sourcemap: false } } },
});
