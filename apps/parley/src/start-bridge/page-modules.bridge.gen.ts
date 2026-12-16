import type { BridgePageModules } from '@tuturuuu/start-bridge/start/page-render';
import type { pages } from './page-registry.bridge.gen';

type PageFile = (typeof pages)[number]['file'];

export const pageModules = {
  'src/app/[locale]/(auth)/login/page.tsx': {
    page: () => import('../app/[locale]/(auth)/login/page'),
    layouts: [() => import('../app/[locale]/layout')],
  },
  'src/app/[locale]/(studio)/manage/scenarios/page.tsx': {
    page: () => import('../app/[locale]/(studio)/manage/scenarios/page'),
    layouts: [
      () => import('../app/[locale]/layout'),
      () => import('../app/[locale]/(studio)/layout'),
    ],
  },
  'src/app/[locale]/(studio)/page.tsx': {
    page: () => import('../app/[locale]/(studio)/page'),
    layouts: [
      () => import('../app/[locale]/layout'),
      () => import('../app/[locale]/(studio)/layout'),
    ],
  },
  'src/app/[locale]/(studio)/scenarios/[scenarioId]/page.tsx': {
    page: () => import('../app/[locale]/(studio)/scenarios/[scenarioId]/page'),
    layouts: [
      () => import('../app/[locale]/layout'),
      () => import('../app/[locale]/(studio)/layout'),
    ],
  },
  'src/app/[locale]/(studio)/sessions/[meetingId]/page.tsx': {
    page: () => import('../app/[locale]/(studio)/sessions/[meetingId]/page'),
    layouts: [
      () => import('../app/[locale]/layout'),
      () => import('../app/[locale]/(studio)/layout'),
    ],
  },
  'src/app/[locale]/(studio)/sessions/new/page.tsx': {
    page: () => import('../app/[locale]/(studio)/sessions/new/page'),
    layouts: [
      () => import('../app/[locale]/layout'),
      () => import('../app/[locale]/(studio)/layout'),
    ],
  },
  'src/app/[locale]/(studio)/sessions/page.tsx': {
    page: () => import('../app/[locale]/(studio)/sessions/page'),
    layouts: [
      () => import('../app/[locale]/layout'),
      () => import('../app/[locale]/(studio)/layout'),
    ],
  },
  'src/app/[locale]/access-denied/page.tsx': {
    page: () => import('../app/[locale]/access-denied/page'),
    layouts: [() => import('../app/[locale]/layout')],
  },
  'src/app/[locale]/r/[code]/page.tsx': {
    page: () => import('../app/[locale]/r/[code]/page'),
    layouts: [() => import('../app/[locale]/layout')],
  },
  'src/app/[locale]/verify-token/page.tsx': {
    page: () => import('../app/[locale]/verify-token/page'),
    layouts: [() => import('../app/[locale]/layout')],
  },
} satisfies Record<PageFile, BridgePageModules>;
