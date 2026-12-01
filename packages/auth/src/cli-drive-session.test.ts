import { describe, expect, it } from 'vitest';
import { createAppCoordinationToken } from './app-coordination';
import { verifyAppSessionToken } from './app-session';
import {
  CLI_DRIVE_SESSION_MAX_TTL_SECONDS,
  createCliAppSession,
  createCliDriveSessionToken,
  verifyCliDriveSessionToken,
} from './cli-session';

const secret = 'cli-drive-session-test-secret';
const wsA = '00000000-0000-4000-8000-000000000001';
const wsB = '00000000-0000-4000-8000-000000000002';
const now = new Date('2026-12-01T12:00:00.000Z');

describe('CLI Drive scoped app sessions', () => {
  it('mints a short-lived workspace- and operation-scoped drive token that cannot act as a general app session', () => {
    const issued = createCliDriveSessionToken(
      {
        email: 'operator@example.test',
        expiresInSeconds: 300,
        operations: ['upload'],
        userId: 'user-1',
        workspaceId: wsA,
      },
      { now, secret }
    );

    expect(issued.targetApp).toBe('drive');
    expect(issued.scopes).toEqual(['drive:storage:upload']);
    expect(issued.claims.workspace_id).toBe(wsA);
    expect(issued.claims.exp - issued.claims.iat).toBe(300);

    // Must never pass normal satellite/platform app-session verification.
    expect(
      verifyAppSessionToken(issued.token, { now, secret, targetApp: 'drive' })
    ).toEqual({
      ok: false,
      error: 'App session missing required scope',
    });

    const verified = verifyCliDriveSessionToken(issued.token, {
      now: new Date(now.getTime() + 60_000),
      requiredOperation: 'upload',
      secret,
      workspaceId: wsA,
    });
    expect(verified.ok).toBe(true);
  });

  it('clamps the issued expiry to the parent CLI access token exp', () => {
    const nowSeconds = Math.floor(now.getTime() / 1000);
    const parentExpiresAt = nowSeconds + 90;
    const issued = createCliDriveSessionToken(
      {
        expiresInSeconds: 600,
        operations: ['upload'],
        parentExpiresAt,
        userId: 'user-1',
        workspaceId: wsA,
      },
      { now, secret }
    );

    expect(issued.expiresInSeconds).toBe(90);
    expect(issued.claims.exp).toBe(parentExpiresAt);

    expect(() =>
      createCliDriveSessionToken(
        {
          expiresInSeconds: 300,
          operations: ['upload'],
          parentExpiresAt: nowSeconds,
          userId: 'user-1',
          workspaceId: wsA,
        },
        { now, secret }
      )
    ).toThrow(/Parent CLI session has expired/u);
  });

  it('rejects wrong workspace with 403 and wrong operation with 403', () => {
    const issued = createCliDriveSessionToken(
      {
        operations: ['list'],
        userId: 'user-1',
        workspaceId: wsA,
      },
      { now, secret }
    );

    expect(
      verifyCliDriveSessionToken(issued.token, {
        now,
        requiredOperation: 'list',
        secret,
        workspaceId: wsB,
      })
    ).toEqual({
      ok: false,
      error: 'Token is not valid for this workspace',
      status: 403,
    });

    expect(
      verifyCliDriveSessionToken(issued.token, {
        now,
        requiredOperation: 'upload',
        secret,
        workspaceId: wsA,
      })
    ).toEqual({
      ok: false,
      error: 'Insufficient token scope',
      status: 403,
    });
  });

  it('enforces the 15-minute TTL ceiling at issuance and verification', () => {
    expect(() =>
      createCliDriveSessionToken(
        {
          expiresInSeconds: CLI_DRIVE_SESSION_MAX_TTL_SECONDS + 1,
          operations: ['stat'],
          userId: 'user-1',
          workspaceId: wsA,
        },
        { now, secret }
      )
    ).toThrow(/TTL/u);

    const forgedOverTtl = createAppCoordinationToken(
      {
        expiresInSeconds: CLI_DRIVE_SESSION_MAX_TTL_SECONDS + 60,
        originApp: 'cli',
        scopes: ['drive:storage:stat'],
        targetApp: 'drive',
        userId: 'user-1',
        workspaceId: wsA,
      },
      { now, secret }
    );

    expect(
      verifyCliDriveSessionToken(forgedOverTtl.token, {
        now,
        requiredOperation: 'stat',
        secret,
        workspaceId: wsA,
      })
    ).toEqual({
      ok: false,
      error: 'CLI drive session TTL exceeds limit',
      status: 401,
    });
  });

  it('rejects raw CLI sessions, expired tokens, and broad drive sessions', () => {
    const cli = createCliAppSession({ userId: 'user-1' }, { now, secret });
    expect(
      verifyCliDriveSessionToken(cli.access.token, {
        now,
        requiredOperation: 'list',
        secret,
        workspaceId: wsA,
      })
    ).toMatchObject({ ok: false, status: 401 });

    const expired = createCliDriveSessionToken(
      {
        expiresInSeconds: 60,
        operations: ['stat'],
        userId: 'user-1',
        workspaceId: wsA,
      },
      { now, secret }
    );
    expect(
      verifyCliDriveSessionToken(expired.token, {
        now: new Date(now.getTime() + 61_000),
        requiredOperation: 'stat',
        secret,
        workspaceId: wsA,
      })
    ).toMatchObject({ ok: false, status: 401 });
  });
});
