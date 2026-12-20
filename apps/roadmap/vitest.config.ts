import { defineConfig } from 'vitest/config';

// The roadmap's Vitest files, from this app and @tuturuuu/roadmap-core. The
// package test script runs them after `node --test`, which names the Node test
// files; scripts/test-ownership.test.mjs checks both lists. The Day plan
// journey sets its own jsdom environment.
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
      'src/router-boot-handoff.test.ts',
      'src/worker.test.ts',
      '../../packages/roadmap-core/src/tech-stack.test.ts',
      '../../packages/roadmap-core/src/tech-stack-api-role.test.ts',
      '../../packages/roadmap-core/src/tech-stack-cf-assign.test.ts',
      '../../packages/roadmap-core/src/live/stack-probe.test.ts',
      '../../packages/roadmap-core/src/live/stack-probe-web-families.test.ts',
    ],
  },
});
