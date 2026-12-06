import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The signer has no public ingress and holds exactly two secrets: every
// caller arrives through a service binding (or a route a separate reviewed
// change adds), and the shipped config carries no other credential.
const config = readFileSync(
  new URL('../cloudflare.config.ts', import.meta.url),
  'utf8'
);
const code = config
  .split('\n')
  .filter((line) => !line.trim().startsWith('//'))
  .join('\n');

describe('mount acceptance signer config', () => {
  it('keeps workers.dev and preview URLs off', () => {
    expect(code).toMatch(/workersDev:\s*false/u);
    expect(code).toMatch(/previewUrls:\s*false/u);
  });

  it('declares no routes or custom domains', () => {
    expect(code).not.toMatch(/\broutes?\b|customDomains?|\bdomains?\s*:/u);
  });

  it('binds only the signing key, the caller key and the ledger object', () => {
    const bound = [
      ...code.matchAll(/^\s{6}([A-Z][A-Z0-9_]+):\s*bindings\./gmu),
    ].map((match) => match[1]);
    expect(bound).toEqual([
      'MOUNT_ACCEPTANCE_SIGNING_KEY',
      'MOUNT_ACCEPTANCE_CALLER_KEY',
      'SIGNER_LEDGER',
    ]);
    expect(code).toMatch(
      /MOUNT_ACCEPTANCE_SIGNING_KEY:\s*bindings\.secret\(\)/u
    );
    expect(code).toMatch(
      /MOUNT_ACCEPTANCE_CALLER_KEY:\s*bindings\.secret\(\)/u
    );
    expect(code).not.toMatch(
      /bindings\.(?:text|service|kv|r2|d1|queue|hyperdrive|secretsStore|rateLimit)\b/u
    );
  });

  it('holds no Cloudflare, deploy or GitHub credential and no queue or schedule', () => {
    expect(code).not.toMatch(
      /CLOUDFLARE|CF_API|GITHUB|GH_TOKEN|DEPLOY|queues?\b|cron|schedule|triggers/iu
    );
  });

  it('bounds CPU and subrequests', () => {
    expect(code).toMatch(
      /limits:\s*\{\s*cpuMs:\s*30,\s*subrequests:\s*4\s*\}/u
    );
  });

  it('keeps invocation logs off, so no request header is recorded', () => {
    expect(code).toMatch(/invocationLogs:\s*false/u);
    expect(code).not.toMatch(/invocationLogs:\s*true/u);
    expect(code).not.toMatch(/logpush|tail_consumers|tailConsumers/iu);
  });

  it('keeps the ledger on SQLite storage and enables no compatibility flag', () => {
    expect(
      code.match(/exports\.durableObject\(\{ storage: 'sqlite' \}\)/gu)
    ).toHaveLength(1);
    expect(code).not.toMatch(/compatibilityFlags/u);
  });

  it('names the Worker the packet and the verifier expect', () => {
    expect(code).toMatch(/name:\s*'tuturuuu-mount-acceptance-signer'/u);
    expect(code).toMatch(/accountId:\s*'e8912e2867beecc673d171907bf09649'/u);
  });
});
