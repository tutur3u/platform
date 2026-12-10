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
  // Source maps were never uploaded for this Worker; keep the artifact equal.
  environments: { worker: { build: { sourcemap: false } } },
});
