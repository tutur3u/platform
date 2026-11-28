import { beforeEach, describe, expect, it, vi } from 'vitest';

const fixtures = vi.hoisted(() => ({
  requireOperator: vi.fn(),
  proof: vi.fn(),
  admit: vi.fn(),
  audit: vi.fn(),
}));

vi.mock('@/lib/qa-test-users/authorization', () => ({
  requireQaOperator: fixtures.requireOperator,
}));
vi.mock('@/lib/qa-test-users/ci-policy', () => ({
  admitCiTarget: fixtures.admit,
  auditCi: fixtures.audit,
  ciRefusalBody: (refusal: { reason: string }) => ({ reason: refusal.reason }),
}));
vi.mock('@/lib/integrations/upskii/qa-proof', () => ({
  requestUpskiiQaProof: fixtures.proof,
}));

const { POST } = await import('./route');
const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const userId = uuid(1);
const tuple = {
  operationId: uuid(2),
  classId: '00000000-0000-4000-8000-00000000000a',
  upskiiUserId: uuid(4),
  linkId: uuid(5),
};

function send(input = tuple) {
  return POST(
    new Request('https://tuturuuu.com', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    }),
    { params: Promise.resolve({ userId }) }
  );
}

describe('QA class grant installation', () => {
  const rows = new Map<string, Record<string, string>>();

  beforeEach(() => {
    rows.clear();
    fixtures.proof.mockReset();
    fixtures.admit.mockReset();
    fixtures.audit.mockClear();
    fixtures.requireOperator.mockResolvedValue({
      ok: true,
      principal: { kind: 'staff' },
      operator: { id: uuid(6) },
      admin: {
        schema: () => ({
          from: () => ({
            upsert: async (row: Record<string, string>) => {
              if (row.operation_id && !rows.has(row.operation_id))
                rows.set(row.operation_id, row);
              return { error: null };
            },
            update: ({ expires_at }: { expires_at: string }) => ({
              eq: (_operation: string, operationId: string) => ({
                eq: (_class: string, classId: string) => ({
                  eq: (_link: string, linkId: string) => ({
                    gt: async () => {
                      const row = rows.get(operationId);
                      if (
                        row?.class_id === classId &&
                        row.link_id === linkId &&
                        row.expires_at &&
                        row.expires_at > expires_at
                      )
                        row.expires_at = expires_at;
                      return { error: null };
                    },
                  }),
                }),
              }),
            }),
            select: () => ({
              eq: (_column: string, operationId: string) => ({
                maybeSingle: async () => ({
                  data: rows.get(operationId),
                  error: null,
                }),
              }),
            }),
          }),
        }),
      },
    });
  });

  it('keeps the original expiry and rejects a different class on replay', async () => {
    const firstExpiry = Date.now() + 60_000;
    fixtures.proof.mockResolvedValue(firstExpiry);
    const first = await send();
    expect(first.status).toBe(200);

    fixtures.proof.mockResolvedValue(firstExpiry + 60_000);
    const repeat = await send();
    expect(repeat.status).toBe(200);
    expect(await repeat.json()).toEqual(await first.json());
    expect((await send({ ...tuple, classId: uuid(7) })).status).toBe(409);
    expect(rows.size).toBe(1);
    expect(fixtures.proof).toHaveBeenCalledTimes(2);
    expect((await send({ ...tuple, linkId: uuid(7) })).status).toBe(409);
    expect(fixtures.proof).toHaveBeenCalledTimes(2);
  });

  it('canonicalizes UUIDs and shortens the saved expiry on replay', async () => {
    const expiry = Date.now() + 60_000;
    fixtures.proof.mockResolvedValue(expiry);
    const first = await send({
      ...tuple,
      classId: tuple.classId.toUpperCase(),
    });
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ classId: tuple.classId });

    fixtures.proof.mockResolvedValue(expiry - 30_000);
    const repeat = await send();
    expect(repeat.status).toBe(200);
    expect(await repeat.json()).toMatchObject({
      expiresAt: new Date(expiry - 30_000).toISOString(),
    });
    expect(rows.get(tuple.operationId)?.expires_at).toBe(
      new Date(expiry - 30_000).toISOString()
    );
  });

  it('rejects invalid and expired operations before proof', async () => {
    expect((await send({ ...tuple, linkId: 'invalid' })).status).toBe(400);
    rows.set(tuple.operationId, {
      class_id: tuple.classId,
      link_id: tuple.linkId,
      expires_at: new Date(Date.now() - 1000).toISOString(),
    });
    expect((await send()).status).toBe(409);
    expect(fixtures.proof).not.toHaveBeenCalled();
  });

  it('audits CI target refusal before contacting Upskii', async () => {
    const claims = { runId: 'fixture' };
    const admin = {};
    fixtures.requireOperator.mockResolvedValue({
      ok: true,
      principal: { kind: 'github-ci', claims },
      operator: { id: uuid(6) },
      admin,
    });
    fixtures.admit.mockResolvedValue({ status: 403, reason: 'owner_mismatch' });
    expect((await send()).status).toBe(403);
    expect(fixtures.admit).toHaveBeenCalledWith(admin, userId, uuid(6));
    expect(fixtures.audit).toHaveBeenCalledWith(
      'grant-upskii-class',
      claims,
      { ...tuple, userId, outcome: 'owner_mismatch' },
      'warn'
    );
    expect(fixtures.proof).not.toHaveBeenCalled();
  });

  it('persists nothing when the upstream proof is refused', async () => {
    fixtures.proof.mockResolvedValue(null);
    expect((await send()).status).toBe(403);
    expect(rows.size).toBe(0);
  });
});
