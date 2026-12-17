/// <reference path="./env.d.ts" />
import {
  type AppTechStack,
  parseStackObservation,
  type StackObservation,
} from './tech-stack.ts';

/**
 * The tech stack and live versions this build observed, embedded by Vite
 * (build-defines.ts). They sit apart from tech-stack.ts because other apps
 * type-check that module through live/status.ts and do not declare the
 * roadmap's build-time globals.
 */
export const BUILD_TECH_STACK: readonly AppTechStack[] =
  typeof __ROADMAP_TECH_STACK__ === 'undefined' ? [] : __ROADMAP_TECH_STACK__;

export const BUILD_STACK_LIVE: StackObservation = parseStackObservation(
  typeof __ROADMAP_STACK_LIVE__ === 'undefined' ? null : __ROADMAP_STACK_LIVE__
);
