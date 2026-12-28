import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NextResponse } from 'next/server';
import { clearAppSessionCookie } from '@tuturuuu/auth/app-session';
import { expect, it } from 'vitest';

it('does not end a Worlds session or its pending verifier on generic app cookie refresh', () => {
  const response = NextResponse.json({});
  clearAppSessionCookie(response);
  expect(
    response.headers
      .getSetCookie()
      .some((write) => write.startsWith('__Secure-worlds_'))
  ).toBe(false);
});

it('requires Web identity writers to finish the account change', () => {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  // Mobile exchanges reject browser requests. Enrollment uses an isolated non-persistent client.
  const detached = new Set([
    'legacy-api-routes/v1/auth/mobile/verify-otp/route.ts',
    'legacy-api-routes/v1/auth/mobile/password-login/route.ts',
    'app/api/v1/auth/fleet-smoke/route.ts',
  ]);
  const writes =
    /\b(?:switchWebAccount|removeWebAccount|logoutCurrentWebAccount|logoutAllWebAccounts|passwordLogin|verifyOtp|setAuthRecoverySessionCookies|clearAccountSwitchSession|(?:auth\.)?(?:signInWithPassword|exchangeCodeForSession|signOut|setSession))\s*\(/u;
  const missing: string[] = [];
  let checked = 0;
  for (const dir of ['app', 'legacy-api-routes']) {
    const folder = join(root, dir);
    for (const file of readdirSync(folder, {
      recursive: true,
      encoding: 'utf8',
    })) {
      if (!file.endsWith('/route.ts')) continue;
      const path = join(folder, file);
      const name = relative(root, path);
      const source = readFileSync(path, 'utf8');
      if (detached.has(name) || !writes.test(source)) continue;
      checked++;
      if (!/\bfinishWebIdentityChange\s*\(/u.test(source)) missing.push(name);
    }
  }
  expect(checked).toBeGreaterThanOrEqual(11);
  expect(missing).toEqual([]);
});
