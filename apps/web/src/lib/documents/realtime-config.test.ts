import { afterEach, expect, it, vi } from 'vitest';
import { offerDocsRealtime } from './realtime-config';

const { getFeatureFlag } = vi.hoisted(() => ({ getFeatureFlag: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/utils/feature-flags/core', () => ({ getFeatureFlag }));
vi.mock('@tuturuuu/utils/account-benefits-server', () => ({
  accountPrivateRpc: vi.fn(),
}));

afterEach(() => vi.unstubAllEnvs());

it('keeps REST editing when the Worker configuration is absent', async () => {
  const document = '6805de7e-8115-4ff8-80cd-14e663a8be9a';
  vi.stubEnv('DOCS_REALTIME_DOCUMENT_IDS', document);
  vi.stubEnv('DOCS_REALTIME_WORKER_URL', '');
  expect(await offerDocsRealtime('workspace', document)).toBe(false);
  expect(getFeatureFlag).not.toHaveBeenCalled();
});
