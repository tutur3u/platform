import { execFileSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { certificateFingerprint } from './sso-trusted-certificates.mjs';

export const CLIENT = '39120000-0000-4000-8000-0000000000c1';
export const OTHER_CLIENT = '39120000-0000-4000-8000-0000000000c2';
export const KEY_A = 'A'.repeat(42) + 'E';
export const KEY_B = 'B'.repeat(42) + 'E';

/** A throwaway self-signed certificate; its private key is discarded. */
export function certificate({ bits = 2048 } = {}) {
  const { privateKey } = generateKeyPairSync('rsa', {
    modulusLength: bits,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  const directory = mkdtempSync(join(tmpdir(), 'sso-signer-cert-'));
  try {
    const key = join(directory, 'key.pem');
    writeFileSync(key, privateKey, { mode: 0o600 });
    const args = ['req', '-new', '-x509', '-key', key, '-sha256', '-days', '1'];
    return execFileSync(
      'openssl',
      [...args, '-subj', '/CN=Disposable signer test'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/** The variables of a signer that can sign for one client. */
export function signingVariables(pem, edit = () => {}) {
  const entry = {
    client: CLIENT,
    protocol: 'saml',
    certificate: pem,
    entityId: 'opaque-service-provider',
    idpEntityId: `https://tuturuuu.com/api/v1/sso/saml/${CLIENT}/metadata`,
    acsUrls: ['https://sp.example.test/acs'],
    emailDomains: ['example.test'],
  };
  edit(entry);
  return {
    SSO_SIGNER_ENV: 'production',
    SSO_SIGNER_KEYS: JSON.stringify({ 'saml-1': entry }),
    SSO_SIGNER_PERMIT_PUBLIC_KEY: KEY_A,
    SSO_SIGNER_TRANSACTION_CHECK: 'database',
    SSO_SIGNER_HYPERDRIVE_ID: 'a'.repeat(32),
    SSO_SAML_TRUSTED_CERTIFICATES: JSON.stringify({
      [CLIENT]: [certificateFingerprint(pem)],
    }),
  };
}

/** What the signer's config emits for these variables. */
export function emittedSigner(env = {}, edit = () => {}) {
  const text = (name) => ({ type: 'text', value: env[name] ?? '' });
  const object = (exportName) => ({
    type: 'durable-object',
    worker: 'tuturuuu-sso-signer',
    exportName,
  });
  const storage = { type: 'durable-object', storage: 'sqlite' };
  const config = {
    accountId: 'e8912e2867beecc673d171907bf09649',
    buildContext: { mode: 'production', isPreview: false },
    worker: {
      name: 'tuturuuu-sso-signer',
      compatibilityDate: '2026-09-28',
      compatibilityFlags: ['nodejs_compat'],
      workersDev: false,
      previewUrls: false,
      observability: {
        enabled: true,
        logs: { enabled: true, invocationLogs: false },
      },
      env: {
        SSO_SIGNER_ENV: text('SSO_SIGNER_ENV'),
        SSO_SIGNER_FENCE_FLOOR: text('SSO_SIGNER_FENCE_FLOOR'),
        SSO_SIGNER_DAILY_BUDGET: text('SSO_SIGNER_DAILY_BUDGET'),
        SSO_SIGNER_KEYS: text('SSO_SIGNER_KEYS'),
        SSO_SIGNER_PERMIT_PUBLIC_KEY: text('SSO_SIGNER_PERMIT_PUBLIC_KEY'),
        SSO_SIGNER_TRANSACTION_CHECK: text('SSO_SIGNER_TRANSACTION_CHECK'),
        SSO_SIGNER_DB: {
          type: 'hyperdrive',
          id: env.SSO_SIGNER_HYPERDRIVE_ID || '0'.repeat(32),
        },
        SSO_SIGNER_REQUEST_KEY: { type: 'secret' },
        SSO_SIGNER_CONTROL_KEY: { type: 'secret' },
        ...(env.SSO_SIGNER_KEYS && {
          SSO_SIGNING_KEY_SAML_1: { type: 'secret' },
        }),
        SIGNER_CONTROL: object('SignerControl'),
        SIGNER_BUDGET: object('SignerBudget'),
        SIGNER_REPLAY: object('SignerReplay'),
      },
      exports: {
        SignerControl: { ...storage },
        SignerBudget: { ...storage },
        SignerReplay: { ...storage },
      },
      manifest: { type: 'partial', mainModule: 'index.js', modules: {} },
    },
  };
  edit(config);
  return config;
}
