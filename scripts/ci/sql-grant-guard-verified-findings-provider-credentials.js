// Exact-source dispositions for private credential broker roles and routines.
module.exports = [
  {
    path: 'apps/database/supabase/migrations/20261129150000_ai_provider_credentials.sql',
    line: 92,
    rule: 'dynamic-sql-review',
    fileDigest:
      '7bbcbfb01adc14f45763e5d5c31e20972a72fb715ed6704f6a1c61e0d7eec7c6',
    digest: 'a27b75e282edb52548bed729b935e98ac43511ab85bf6ef0122ec845d0a64cae',
    reason:
      'Static DO block creates fixed NOLOGIN, NOINHERIT, NOBYPASSRLS broker roles and rejects unexpected flags. It executes no dynamic SQL.',
  },
  {
    path: 'apps/database/supabase/migrations/20261129150000_ai_provider_credentials.sql',
    line: 126,
    rule: 'rollback-safety',
    fileDigest:
      '7bbcbfb01adc14f45763e5d5c31e20972a72fb715ed6704f6a1c61e0d7eec7c6',
    digest: 'a42c69b3890ecd8973cbd46258aee89847e43ce2bd9edee0e4957afcb019b779',
    reason:
      'The migration session can SET ROLE to create functions as their constrained owner. Membership is granted to current_user with INHERIT FALSE and without ADMIN OPTION.',
  },
  {
    path: 'apps/database/supabase/migrations/20261129150000_ai_provider_credentials.sql',
    line: 157,
    rule: 'function-acl',
    fileDigest:
      '7bbcbfb01adc14f45763e5d5c31e20972a72fb715ed6704f6a1c61e0d7eec7c6',
    digest: '3f6b05a244dc1a372e901dfcdacbe7d777993c94ad2cbd8a339e41fdec36ce7e',
    reason:
      'The owning definer revokes EXECUTE from PUBLIC, anon, authenticated, authenticator and service_role. The explicit broker grant is to ai_provider_credentials_runtime.',
  },
  {
    path: 'apps/database/supabase/migrations/20261129150000_ai_provider_credentials.sql',
    line: 202,
    rule: 'function-acl',
    fileDigest:
      '7bbcbfb01adc14f45763e5d5c31e20972a72fb715ed6704f6a1c61e0d7eec7c6',
    digest: 'fa0958ad55e26e8c62083c0657997d4762774afe600b715d2ab58d3f9b871a45',
    reason:
      'The owning definer revokes EXECUTE from PUBLIC, anon, authenticated, authenticator and service_role. The explicit broker grant is to ai_provider_credentials_admin.',
  },
  {
    path: 'apps/database/supabase/migrations/20261129150000_ai_provider_credentials.sql',
    line: 237,
    rule: 'function-acl',
    fileDigest:
      '7bbcbfb01adc14f45763e5d5c31e20972a72fb715ed6704f6a1c61e0d7eec7c6',
    digest: '9d4c65068e0365c09b75a350eb55b73b43dfee01b586ecd827243e1bf7b7334c',
    reason:
      'The owning definer revokes EXECUTE from PUBLIC, anon, authenticated, authenticator and service_role. The explicit broker grant is to ai_provider_credentials_admin.',
  },
  {
    path: 'apps/database/supabase/migrations/20261129150000_ai_provider_credentials.sql',
    line: 409,
    rule: 'function-acl',
    fileDigest:
      '7bbcbfb01adc14f45763e5d5c31e20972a72fb715ed6704f6a1c61e0d7eec7c6',
    digest: 'afde99bb92edf1b34331db16718cda017106dec85a5c529d37498c13028c49ae',
    reason:
      'The owning definer revokes EXECUTE from PUBLIC, anon, authenticated, authenticator and service_role. The explicit broker grant is to ai_provider_credentials_verify.',
  },
  {
    path: 'apps/database/supabase/migrations/20261129150000_ai_provider_credentials.sql',
    line: 434,
    rule: 'function-acl',
    fileDigest:
      '7bbcbfb01adc14f45763e5d5c31e20972a72fb715ed6704f6a1c61e0d7eec7c6',
    digest: '6f36020eafcb75fd0bafd1fad09a0ba1ebf29ab62bf42fd5b640725265d9d5e0',
    reason:
      'The owning definer revokes EXECUTE from PUBLIC, anon, authenticated, authenticator and service_role. The explicit broker grant is to ai_provider_credentials_admin.',
  },
  {
    path: 'apps/database/supabase/migrations/20261129150000_ai_provider_credentials.sql',
    line: 493,
    rule: 'dynamic-sql-review',
    fileDigest:
      '7bbcbfb01adc14f45763e5d5c31e20972a72fb715ed6704f6a1c61e0d7eec7c6',
    digest: 'bc70bbb3865d7a93070c57bf19f21bf59dd959e78b8e225fff295e7aeadfbf9b',
    reason:
      'Static DO block checks effective EXECUTE on fixed signatures and raises if the broker ACL differs. It executes no dynamic SQL.',
  },
  {
    path: 'apps/database/supabase/migrations/20261129160000_ai_provider_credential_slots.sql',
    line: 5,
    rule: 'function-acl',
    fileDigest:
      '78af283a41f89b028e8f1b0285ff04f5c7b45d5a8aa22f98e585e14c3e6b9ed8',
    digest: 'de1cd27448e1db617a4e06bfff40b55cd19e1ddef0eb2da7c987b87849753378',
    reason:
      'The owning definer revokes EXECUTE from PUBLIC, anon, authenticated, authenticator and service_role. The explicit broker grant is to ai_provider_credentials_admin.',
  },
  {
    path: 'apps/database/supabase/migrations/20261129160000_ai_provider_credential_slots.sql',
    line: 5,
    rule: 'definer-search-path',
    fileDigest:
      '78af283a41f89b028e8f1b0285ff04f5c7b45d5a8aa22f98e585e14c3e6b9ed8',
    digest: 'de1cd27448e1db617a4e06bfff40b55cd19e1ddef0eb2da7c987b87849753378',
    reason:
      'The empty search_path retains implicit pg_catalog lookup. All referenced credential relations and row types are explicitly qualified in private, leaving no user-controlled relation lookup.',
  },
  {
    path: 'apps/database/supabase/migrations/20261129160000_ai_provider_credential_slots.sql',
    line: 22,
    rule: 'function-acl',
    fileDigest:
      '78af283a41f89b028e8f1b0285ff04f5c7b45d5a8aa22f98e585e14c3e6b9ed8',
    digest: 'aaed339dcadc6af8abf6aeae6bd5be9139547d7cf59120382b02e2b28234bafe',
    reason:
      'The owning definer revokes EXECUTE from PUBLIC, anon, authenticated, authenticator and service_role. The explicit broker grant is to ai_provider_credentials_admin.',
  },
  {
    path: 'apps/database/supabase/migrations/20261129160000_ai_provider_credential_slots.sql',
    line: 22,
    rule: 'definer-search-path',
    fileDigest:
      '78af283a41f89b028e8f1b0285ff04f5c7b45d5a8aa22f98e585e14c3e6b9ed8',
    digest: 'aaed339dcadc6af8abf6aeae6bd5be9139547d7cf59120382b02e2b28234bafe',
    reason:
      'The empty search_path retains implicit pg_catalog lookup. All referenced credential relations and row types are explicitly qualified in private, leaving no user-controlled relation lookup.',
  },
  {
    path: 'apps/database/supabase/migrations/20261129160000_ai_provider_credential_slots.sql',
    line: 28,
    rule: 'function-acl',
    fileDigest:
      '78af283a41f89b028e8f1b0285ff04f5c7b45d5a8aa22f98e585e14c3e6b9ed8',
    digest: 'd9395b065ff095bfc9f382e1e2709501c7ec10bab47c66c7d715e77081e99cdc',
    reason:
      'The owning definer revokes EXECUTE from PUBLIC, anon, authenticated, authenticator and service_role. The explicit broker grant is to ai_provider_credentials_admin.',
  },
  {
    path: 'apps/database/supabase/migrations/20261129160000_ai_provider_credential_slots.sql',
    line: 28,
    rule: 'definer-search-path',
    fileDigest:
      '78af283a41f89b028e8f1b0285ff04f5c7b45d5a8aa22f98e585e14c3e6b9ed8',
    digest: 'd9395b065ff095bfc9f382e1e2709501c7ec10bab47c66c7d715e77081e99cdc',
    reason:
      'The empty search_path retains implicit pg_catalog lookup. All referenced credential relations and row types are explicitly qualified in private, leaving no user-controlled relation lookup.',
  },
  {
    path: 'apps/database/supabase/migrations/20261201172800_ai_provider_credential_login_roles.sql',
    line: 74,
    rule: 'rollback-safety',
    fileDigest:
      '29d1c80faac63a5ebca76c1e614fe38db540d32046339db8b32966f6313faf24',
    digest: '9673e3b4042bcb4d2cf2423ecbc82457ddaef631406452d04715d8e136d4d000',
    reason:
      'Static 1-to-1 inheritance grant from ai_provider_credentials_admin to passwordless LOGIN role tuturuuu_ai_provider_admin_login with ADMIN FALSE and SET FALSE.',
  },
  {
    path: 'apps/database/supabase/migrations/20261201172800_ai_provider_credential_login_roles.sql',
    line: 76,
    rule: 'rollback-safety',
    fileDigest:
      '29d1c80faac63a5ebca76c1e614fe38db540d32046339db8b32966f6313faf24',
    digest: '7f7703d4ee7a3f9b7c5b19b0f75a6e4b1a3139b80b6865c4fd32d9873431cdd3',
    reason:
      'Static 1-to-1 inheritance grant from ai_provider_credentials_verify to passwordless LOGIN role tuturuuu_ai_provider_verify_login with ADMIN FALSE and SET FALSE.',
  },
  {
    path: 'apps/database/supabase/migrations/20261201172800_ai_provider_credential_login_roles.sql',
    line: 78,
    rule: 'rollback-safety',
    fileDigest:
      '29d1c80faac63a5ebca76c1e614fe38db540d32046339db8b32966f6313faf24',
    digest: 'af81e416caa5da5c3718deccc8685a89ff4573091a5b9b7e7b41fb99cc589751',
    reason:
      'Static 1-to-1 inheritance grant from ai_provider_credentials_runtime to passwordless LOGIN role tuturuuu_ai_provider_runtime_login with ADMIN FALSE and SET FALSE.',
  },
];
