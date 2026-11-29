import { describe, expect, it } from 'vitest';
import {
  buildCredentialInput,
  clearCredentialSecrets,
  EMPTY_CREDENTIAL_DRAFT,
} from './credential-draft';

describe('buildCredentialInput', () => {
  it('requires a trimmed API key for key-based providers', () => {
    expect(
      buildCredentialInput('openai', { ...EMPTY_CREDENTIAL_DRAFT, apiKey: ' ' })
    ).toEqual({ error: 'api_key_required', ok: false });
    expect(
      buildCredentialInput('anthropic', {
        ...EMPTY_CREDENTIAL_DRAFT,
        apiKey: ' fixture-key ',
      })
    ).toEqual({ credential: { apiKey: 'fixture-key' }, ok: true });
  });

  it('sends Vertex the parsed service account object, not its JSON text', () => {
    const result = buildCredentialInput('google_vertex', {
      ...EMPTY_CREDENTIAL_DRAFT,
      location: 'europe-west4',
      projectId: ' fixture-project ',
      serviceAccountJson: '{"type":"service_account"}',
    });
    expect(result).toEqual({
      credential: {
        location: 'europe-west4',
        projectId: 'fixture-project',
        serviceAccount: { type: 'service_account' },
      },
      ok: true,
    });
  });

  it('rejects missing project, missing and non-object service accounts', () => {
    const vertex = { ...EMPTY_CREDENTIAL_DRAFT, projectId: 'p' };
    expect(
      buildCredentialInput('google_vertex', { ...vertex, projectId: '' })
    ).toEqual({ error: 'project_id_required', ok: false });
    expect(buildCredentialInput('google_vertex', vertex)).toEqual({
      error: 'service_account_required',
      ok: false,
    });
    for (const serviceAccountJson of ['{', '[]', '"text"', 'null']) {
      expect(
        buildCredentialInput('google_vertex', { ...vertex, serviceAccountJson })
      ).toEqual({ error: 'service_account_invalid', ok: false });
    }
  });
});

describe('credential draft helpers', () => {
  it('clears only secret fields', () => {
    expect(
      clearCredentialSecrets({
        apiKey: 'k',
        location: 'us-east4',
        projectId: 'p',
        serviceAccountJson: '{}',
      })
    ).toEqual({
      apiKey: '',
      location: 'us-east4',
      projectId: 'p',
      serviceAccountJson: '',
    });
  });
});
