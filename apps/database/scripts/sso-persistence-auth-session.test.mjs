import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { assertAuthUsersUseAuthAdmin } from './auth-admin-session.mjs';

const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8');

test('auth user bootstrap uses the GoTrue role the platform-role guard admits', () => {
  assertAuthUsersUseAuthAdmin(
    read('../supabase/tests/sso-persistence.sql'),
    'SSO fixture'
  );
  assertAuthUsersUseAuthAdmin(
    read('../supabase/tests/sso-pilot-readiness.sql'),
    'SSO pilot fixture'
  );
  assertAuthUsersUseAuthAdmin(
    read('../supabase/tests/sso-remembered-consent.sql'),
    'SSO remember fixture'
  );
  assertAuthUsersUseAuthAdmin(
    read('./sso-persistence-concurrency.mjs'),
    'SSO concurrency'
  );
  for (const file of [
    './sso-persistence-management-races.mjs',
    './sso-persistence-rehearsal.mjs',
  ])
    assertAuthUsersUseAuthAdmin(read(file), file);
});
