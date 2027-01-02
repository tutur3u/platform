// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { microsoftOAuthClient } from './microsoft-oauth-client';

it('keeps the real Microsoft SDK logger silent even during development', () => {
  vi.stubEnv('NODE_ENV', 'development');
  const logs = (['log', 'debug', 'warn', 'error', 'info'] as const).map(
    (level) => vi.spyOn(console, level).mockImplementation(() => {})
  );
  try {
    const client = microsoftOAuthClient({
      clientId: 'test-client',
      clientSecret: 'fixture',
      tenantId: 'common',
      redirectUri: 'https://calendar.example/callback',
    });
    const logger = client.getLogger();
    logger.error('private provider response', 'fixture');
    logger.errorPii('private account name', 'fixture');
    for (const log of logs) expect(log).not.toHaveBeenCalled();
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  }
});
