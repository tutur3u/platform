import { defineConfig } from 'vitest/config';

// Pulse component tests. The package test script runs these after
// `node --test`. Node test files are not included.
export default defineConfig({
  test: {
    environment: 'node',
    include: [
      'src/pulse/pulse-releases.test.tsx',
      'src/pulse/pulse-tech-stack.test.tsx',
    ],
  },
});
