import { cloudflare } from '@cloudflare/vite-plugin';
import { defineConfig } from 'vite-plus';

export default defineConfig({
  environments: { worker: { build: { sourcemap: false } } },
  plugins: [
    cloudflare({
      inspectorPort: false,
      remoteBindings: false,
      viteEnvironment: { name: 'worker' },
      experimental: { newConfig: { cfBuildOutput: true } },
    }),
  ],
});
