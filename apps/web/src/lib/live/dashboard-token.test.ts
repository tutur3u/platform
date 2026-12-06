import { createHash } from 'node:crypto';
import { Modality } from '@google/genai';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  abort: vi.fn(),
  begin: vi.fn(),
  mark: vi.fn(),
  mint: vi.fn(),
}));

vi.mock('./billing', async (original) => ({
  ...(await original<typeof import('./billing')>()),
  abortLiveBillingSession: mocks.abort,
  beginLiveBillingSession: mocks.begin,
  markLiveTokenIssued: mocks.mark,
}));
vi.mock('./token-builder', () => ({ createConstrainedLiveToken: mocks.mint }));

import {
  dashboardProviderDenialKey,
  mintDashboardLiveToken,
} from './dashboard-token';

const request = {
  accessWsId: 'access',
  billingWsId: 'payer',
  userId: 'actor',
  model: 'gemini-3.8-live',
  tokenConfig: {
    expiresAt: '2026-12-03T20:00:00.000Z',
    systemInstruction: 'Fixture',
    responseModalities: [Modality.AUDIO],
  },
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.abort.mockResolvedValue({ closed: true });
  vi.stubEnv('GOOGLE_LIVE_MODEL', 'gemini-4-live');
  vi.stubEnv(
    'GOOGLE_GENERATIVE_AI_API_KEY',
    `fixture-paid-${crypto.randomUUID()}`
  );
});

afterEach(() => vi.unstubAllEnvs());

it('derives a stable denial cache key without storing the credential', () => {
  const credential = crypto.randomUUID();
  const model = 'gemini-4-live';
  const key = dashboardProviderDenialKey(credential, model);

  expect(key).toMatch(/^[a-f0-9]{64}$/);
  expect(key).toBe(dashboardProviderDenialKey(credential, model));
  expect(key).not.toContain(credential);
  expect(key).not.toBe(
    createHash('sha256')
      .update(JSON.stringify([credential, model]))
      .digest('hex')
  );
  expect(key).not.toBe(
    dashboardProviderDenialKey(credential, 'gemini-3.8-live')
  );
  expect(key).not.toBe(dashboardProviderDenialKey(crypto.randomUUID(), model));
});

it('reconciles the same start before returning a replacement for trusted setup denial', async () => {
  mocks.begin
    .mockResolvedValueOnce({ liveSessionId: 'preferred' })
    .mockResolvedValueOnce({ liveSessionId: 'replacement' });
  mocks.mint
    .mockResolvedValueOnce('auth_tokens/preferred')
    .mockResolvedValueOnce('auth_tokens/replacement');
  const prepareRelay = vi
    .fn()
    .mockResolvedValueOnce({ status: 'model_denied' })
    .mockResolvedValueOnce({ status: 'ready', token: 'relay-ticket' });
  const parameters = { ...request, prepareRelay };
  await expect(mintDashboardLiveToken(parameters)).resolves.toMatchObject({
    billing: { liveSessionId: 'replacement' },
    model: 'gemini-3.8-live',
    token: 'relay-ticket',
  });
  expect(prepareRelay).toHaveBeenNthCalledWith(
    1,
    expect.objectContaining({
      model: 'gemini-4-live',
      token: 'auth_tokens/preferred',
    })
  );
  expect(prepareRelay).toHaveBeenNthCalledWith(
    2,
    expect.objectContaining({
      model: 'gemini-3.8-live',
      token: 'auth_tokens/replacement',
    })
  );
  expect(mocks.abort).toHaveBeenCalledExactlyOnceWith({
    liveSessionId: 'preferred',
    userId: 'actor',
  });
  expect(mocks.abort.mock.invocationCallOrder[0]).toBeLessThan(
    mocks.begin.mock.invocationCallOrder[1]!
  );
});

it('keeps the replacement closed if the original billing session has no closed receipt', async () => {
  mocks.begin.mockResolvedValue({ liveSessionId: 'preferred' });
  mocks.mint.mockResolvedValue('auth_tokens/preferred');
  mocks.abort.mockResolvedValue({ closed: false });
  const prepareRelay = vi.fn().mockResolvedValue({ status: 'model_denied' });
  const parameters = { ...request, prepareRelay };
  await expect(mintDashboardLiveToken(parameters)).rejects.toThrow(
    'Unable to reconcile Live setup'
  );
  expect(mocks.begin).toHaveBeenCalledOnce();
  expect(prepareRelay).toHaveBeenCalledOnce();
});

it('keeps the original reservation when relay evidence is unavailable', async () => {
  mocks.begin.mockResolvedValue({ liveSessionId: 'preferred' });
  mocks.mint.mockResolvedValue('auth_tokens/preferred');
  const prepareRelay = vi.fn().mockResolvedValue({ status: 'failed' });
  const parameters = { ...request, prepareRelay };
  await expect(mintDashboardLiveToken(parameters)).rejects.toThrow(
    'Unable to reconcile Live setup'
  );
  expect(mocks.abort).not.toHaveBeenCalled();
  expect(mocks.begin).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ model: 'gemini-4-live' })
  );
});

it('releases the hold after a verified empty failure without another mint', async () => {
  mocks.begin.mockResolvedValue({ liveSessionId: 'preferred' });
  mocks.mint.mockResolvedValue('auth_tokens/preferred');
  const prepareRelay = vi.fn().mockResolvedValue({ status: 'empty_failure' });
  await expect(
    mintDashboardLiveToken({ ...request, prepareRelay })
  ).rejects.toThrow('Live provider setup failed');
  expect(mocks.abort).toHaveBeenCalledExactlyOnceWith({
    liveSessionId: 'preferred',
    userId: 'actor',
  });
  expect(mocks.begin).toHaveBeenCalledOnce();
});

it('records the token as issued only after the provider setup succeeded', async () => {
  mocks.begin.mockResolvedValue({ liveSessionId: 'session-1' });
  mocks.mint.mockResolvedValue('auth_tokens/one');
  const prepareRelay = vi
    .fn()
    .mockResolvedValue({ status: 'ready', token: 'relay-ticket' });
  await expect(
    mintDashboardLiveToken({ ...request, prepareRelay })
  ).resolves.toMatchObject({ token: 'relay-ticket' });
  expect(mocks.mark).toHaveBeenCalledExactlyOnceWith({
    liveSessionId: 'session-1',
    userId: 'actor',
  });
  expect(prepareRelay.mock.invocationCallOrder[0]).toBeLessThan(
    mocks.mark.mock.invocationCallOrder[0]!
  );
});

it('never records a token that setup refused, so the abort releases the hold', async () => {
  mocks.begin.mockResolvedValue({ liveSessionId: 'session-1' });
  mocks.mint.mockResolvedValue('auth_tokens/one');
  const prepareRelay = vi.fn().mockResolvedValue({ status: 'empty_failure' });
  await expect(
    mintDashboardLiveToken({ ...request, prepareRelay })
  ).rejects.toThrow('Live provider setup failed');
  expect(mocks.mark).not.toHaveBeenCalled();
  expect(mocks.abort).toHaveBeenCalledExactlyOnceWith({
    liveSessionId: 'session-1',
    userId: 'actor',
  });
});

it('does not hand out a token whose issuance could not be recorded', async () => {
  mocks.begin.mockResolvedValue({ liveSessionId: 'session-1' });
  mocks.mint.mockResolvedValue('auth_tokens/one');
  mocks.mark.mockRejectedValue(new Error('unavailable'));
  await expect(mintDashboardLiveToken(request)).rejects.toThrow('unavailable');
  expect(mocks.abort).toHaveBeenCalledOnce();
});
