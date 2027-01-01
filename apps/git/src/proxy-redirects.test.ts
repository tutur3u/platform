// @vitest-environment node
import { vi } from 'vitest';
import { defineAppRedirectTests } from '../../../packages/start-bridge/src/next/app-redirect-fixture';

vi.mock('next-intl/middleware', async () => {
  const { NextResponse } = await import('@tuturuuu/start-bridge/next/server');
  return { default: () => () => NextResponse.next() };
});
vi.mock('next-intl/navigation', () => ({ createNavigation: () => ({}) }));

import { proxy } from './proxy';

defineAppRedirectTests({
  proxy,
  origin: 'https://git.tuturuuu.com',
  page: '/-/internal/repositories',
});
