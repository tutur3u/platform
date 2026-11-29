import { describe, expect, it } from 'vitest';
import {
  AUTH_OAUTH_PROVIDER_OPTIONS,
  AUTH_OAUTH_PROVIDERS,
  getAuthOAuthProviderOptions,
} from './oauth-providers';

describe('auth OAuth providers', () => {
  it('excludes Microsoft Azure from customer login and linking', () => {
    expect(AUTH_OAUTH_PROVIDERS).toEqual(['apple', 'google', 'github']);
  });

  // The email scope is what makes Azure usable for account matching at all, and
  // it is also the whole risk: on the shared `common` issuer the claim is not a
  // mailbox we verified. Asserted here so the pairing stays a deliberate choice.
  it('requests the email scope for Microsoft', () => {
    expect(AUTH_OAUTH_PROVIDER_OPTIONS.azure).toEqual({
      name: 'Microsoft',
      scopes: 'email',
    });
  });

  it('lets a returning Google user pick an account instead of forcing consent', () => {
    expect(getAuthOAuthProviderOptions('google').queryParams?.prompt).toBe(
      'select_account'
    );
  });

  it('adds no optional Google OAuth scopes to focused EduFest sign-in', () => {
    // Supabase supplies email and profile. Exact options prevent accidental
    // extra scopes or incremental grants on the shared Google login path.
    expect(getAuthOAuthProviderOptions('google')).toEqual({
      name: 'Google',
      queryParams: { access_type: 'offline', prompt: 'select_account' },
    });
  });

  it('keeps an options entry for every advertised provider', () => {
    expect(Object.keys(AUTH_OAUTH_PROVIDER_OPTIONS).sort()).toEqual(
      [...AUTH_OAUTH_PROVIDERS, 'azure'].sort()
    );
  });
});
