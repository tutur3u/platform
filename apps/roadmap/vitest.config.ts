import { defineConfig } from 'vitest/config';

// Pulse and Day plan tests. The package test script runs these after
// `node --test`. Node test files are not included. The Day plan journey
// sets its own jsdom environment.
export default defineConfig({
  test: {
    environment: 'node',
    include: [
      'src/pulse/pulse-production.test.tsx',
      'src/pulse/pulse-releases.test.tsx',
      'src/pulse/pulse-tech-stack.test.tsx',
      'src/pulse/day-plan-journey.test.tsx',
      'src/activity-object.test.ts',
      'src/day-plan-model.test.ts',
      'src/day-plan-read.test.ts',
      'src/stack-delivery.test.ts',
      'src/stack-refresh.test.ts',
      'src/worker.test.ts',
    ],
  },
});
