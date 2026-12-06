import { describe, expect, it } from 'vitest';
import { APP_WORKERS, GATEWAY_WORKER } from './allowlist';
import {
  MAX_QA_DURATION_MS,
  MAX_VERIFIED_AGE_MS,
  MAX_VERIFIED_LEAD_MS,
  parseSignRequest,
  RECEIPT_DOMAIN,
  receiptPayload,
} from './receipt';
import { NOW, requestFor, uuid } from './__tests__/harness';

const parse = (value: unknown) => parseSignRequest(value, NOW);

describe('sign request validation', () => {
  it('accepts a request for every allowlisted app', () => {
    for (const app of Object.keys(APP_WORKERS)) {
      expect(parse(requestFor(app))).toMatchObject({ ok: true });
    }
  });

  it.each([
    'webmount',
    'web',
    'tasks',
    'external',
    'playground',
    '__proto__',
    'constructor',
    '',
  ])('refuses the unknown app %j', (app) => {
    expect(parse(requestFor('drive', { app }))).toEqual({
      ok: false,
      error: 'unknown_app',
    });
  });

  const base = requestFor();
  const refused: [string, Record<string, unknown>, string][] = [
    [
      'gateway worker',
      { gateway: { ...base.gateway, worker: 'tuturuuu-web' } },
      'worker_mismatch',
    ],
    [
      'satellite worker of another app',
      { satellite: { ...base.satellite, worker: 'tuturuuu-chat' } },
      'worker_mismatch',
    ],
    [
      'gateway deployment id',
      { gateway: { ...base.gateway, deploymentId: 'x' } },
      'invalid_request',
    ],
    [
      'gateway version id',
      {
        gateway: {
          ...base.gateway,
          versionId: '0000000A-0000-4000-8000-00000000000A',
        },
      },
      'invalid_request',
    ],
    [
      'satellite deployment id',
      { satellite: { ...base.satellite, deploymentId: '' } },
      'invalid_request',
    ],
    [
      'satellite version id',
      { satellite: { ...base.satellite, versionId: 7 } },
      'invalid_request',
    ],
    ['git SHA length', { gitSha: 'a'.repeat(39) }, 'invalid_request'],
    ['git SHA case', { gitSha: 'A'.repeat(40) }, 'invalid_request'],
    ['QA run id', { qaRunId: 'short' }, 'invalid_request'],
    ['QA run id characters', { qaRunId: 'qa run 000001' }, 'invalid_request'],
    [
      'QA evidence digest',
      { qaEvidenceSha256: 'b'.repeat(63) },
      'invalid_request',
    ],
    [
      'verifiedAt format',
      { verifiedAt: '2026-12-01 10:04:30' },
      'invalid_request',
    ],
    ['verifiedAt type', { verifiedAt: 1764583470000 }, 'invalid_request'],
    [
      'a nonce supplied by the caller',
      { nonce: 'A'.repeat(22) },
      'invalid_request',
    ],
    [
      'an expiry supplied by the caller',
      { expiresAt: new Date(NOW + 60_000).toISOString() },
      'invalid_request',
    ],
    [
      'a signature supplied by the caller',
      { signature: 'x' },
      'invalid_request',
    ],
    [
      'a stale verifiedAt',
      {
        captured: {
          ...base.captured,
          qaStartedAt: new Date(
            NOW - MAX_VERIFIED_AGE_MS - 60_000
          ).toISOString(),
        },
        verifiedAt: new Date(NOW - MAX_VERIFIED_AGE_MS - 1000).toISOString(),
      },
      'verified_stale',
    ],
    [
      'a future verifiedAt',
      { verifiedAt: new Date(NOW + MAX_VERIFIED_LEAD_MS + 1000).toISOString() },
      'verified_future',
    ],
    [
      'gateway deployment drift between pre-QA capture and signing',
      { gateway: { ...base.gateway, deploymentId: uuid(7) } },
      'deployment_drift',
    ],
    [
      'gateway version drift between pre-QA capture and signing',
      { gateway: { ...base.gateway, versionId: uuid(7) } },
      'deployment_drift',
    ],
    [
      'satellite deployment drift between pre-QA capture and signing',
      { satellite: { ...base.satellite, deploymentId: uuid(7) } },
      'deployment_drift',
    ],
    [
      'satellite version drift between pre-QA capture and signing',
      { satellite: { ...base.satellite, versionId: uuid(7) } },
      'deployment_drift',
    ],
    [
      'gateway deployed after QA started',
      {
        gateway: {
          ...base.gateway,
          deployedAt: new Date(
            Date.parse(base.captured.qaStartedAt) + 1000
          ).toISOString(),
        },
      },
      'deployed_after_qa_start',
    ],
    [
      'satellite deployed after QA started',
      {
        satellite: {
          ...base.satellite,
          deployedAt: new Date(
            Date.parse(base.captured.qaStartedAt) + 1000
          ).toISOString(),
        },
      },
      'deployed_after_qa_start',
    ],
    [
      'qaStartedAt after verifiedAt',
      {
        captured: {
          ...base.captured,
          qaStartedAt: new Date(
            Date.parse(base.verifiedAt) + 1000
          ).toISOString(),
        },
      },
      'invalid_qa_window',
    ],
    [
      'QA pass longer than one hour',
      {
        captured: {
          ...base.captured,
          qaStartedAt: new Date(
            Date.parse(base.verifiedAt) - MAX_QA_DURATION_MS - 1000
          ).toISOString(),
        },
        gateway: { ...base.gateway, deployedAt: '2026-12-01T08:00:00.000Z' },
        satellite: {
          ...base.satellite,
          deployedAt: '2026-12-01T08:00:00.000Z',
        },
      },
      'invalid_qa_window',
    ],
  ];
  it.each(refused)('refuses %s', (_name, change, error) => {
    expect(parse({ ...base, ...change })).toEqual({ ok: false, error });
  });

  it('refuses extra keys inside an identity and missing fields', () => {
    expect(
      parse({ ...base, gateway: { ...base.gateway, extra: 1 } })
    ).toMatchObject({ ok: false });
    const { qaRunId: _runId, ...without } = base;
    expect(parse(without)).toMatchObject({
      ok: false,
      error: 'invalid_request',
    });
    expect(parse(null)).toMatchObject({ ok: false });
    expect(parse([base])).toMatchObject({ ok: false });
    expect(parse('x')).toMatchObject({ ok: false });
  });

  it('refuses old read-after-QA requests without pre-QA capture or deployedAt', () => {
    const { captured: _captured, ...withoutCaptured } = base;
    expect(parse(withoutCaptured)).toEqual({
      ok: false,
      error: 'invalid_request',
    });
    const { deployedAt: _gDep, ...gwNoDep } = base.gateway;
    const { deployedAt: _sDep, ...satNoDep } = base.satellite;
    expect(parse({ ...base, gateway: gwNoDep, satellite: satNoDep })).toEqual({
      ok: false,
      error: 'invalid_request',
    });
  });

  it('accepts verifiedAt exactly at the window edges', () => {
    expect(
      parse({
        ...base,
        captured: {
          ...base.captured,
          qaStartedAt: new Date(NOW - MAX_VERIFIED_AGE_MS).toISOString(),
        },
        verifiedAt: new Date(NOW - MAX_VERIFIED_AGE_MS).toISOString(),
      })
    ).toMatchObject({ ok: true });
    expect(
      parse({
        ...base,
        verifiedAt: new Date(NOW + MAX_VERIFIED_LEAD_MS).toISOString(),
      })
    ).toMatchObject({ ok: true });
  });

  it('names the gateway worker the verifier reads', () => {
    expect(GATEWAY_WORKER).toBe('tuturuuu-gateway');
  });
});

describe('receipt payload', () => {
  it('binds the v3 domain first and sixteen fields in all', () => {
    const request = requestFor();
    const array = JSON.parse(
      new TextDecoder().decode(
        receiptPayload({
          app: request.app,
          gateway: request.captured.gateway,
          satellite: request.captured.satellite,
          gitSha: request.gitSha,
          qaRunId: request.qaRunId,
          qaEvidenceSha256: request.qaEvidenceSha256,
          qaStartedAt: request.captured.qaStartedAt,
          verifiedAt: request.verifiedAt,
          callback: 'https://tuturuuu.com/drive/verify-token',
          expiresAt: '2026-12-01T11:04:30.000Z',
          nonce: 'A'.repeat(22),
        })
      )
    );
    expect(array).toHaveLength(16);
    expect(array[0]).toBe(RECEIPT_DOMAIN);
    expect(array[0]).toMatch(/\/v3$/u);
  });
});
