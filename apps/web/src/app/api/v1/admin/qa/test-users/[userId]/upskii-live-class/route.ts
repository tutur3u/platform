import { z } from 'zod';
import {
  qaProofTupleSchema,
  qaProofUuid,
} from '@/lib/integrations/upskii/qa-proof-contract';
import { requestUpskiiQaProof } from '@/lib/integrations/upskii/qa-proof';
import { requireQaOperator } from '@/lib/qa-test-users/authorization';
import {
  admitCiTarget,
  auditCi,
  ciRefusalBody,
} from '@/lib/qa-test-users/ci-policy';
import { qaJson, readQaJson } from '@/lib/qa-test-users/http';

const bodySchema = qaProofTupleSchema.omit({ tuturuuuUserId: true });
const storedGrantSchema = z.object({
  class_id: z.uuid(),
  expires_at: z.string(),
  link_id: z.uuid(),
});

type GrantResult = { data: unknown; error: unknown };
type GrantUpdate = PromiseLike<GrantResult> & {
  eq(column: string, value: string): GrantUpdate;
  gt(column: string, value: string): GrantUpdate;
};
type GrantTable = {
  update(row: { expires_at: string }): GrantUpdate;
  select(columns: string): {
    eq(
      column: string,
      value: string
    ): {
      maybeSingle(): PromiseLike<GrantResult>;
    };
  };
  upsert(
    row: Record<string, string>,
    options: { ignoreDuplicates: boolean; onConflict: string }
  ): PromiseLike<GrantResult>;
};

export async function POST(
  request: Request,
  { params }: { params: Promise<{ userId: string }> }
) {
  const access = await requireQaOperator(request);
  if (!access.ok) return access.response;
  const { admin, operator, principal } = access;
  const userId = qaProofUuid.safeParse((await params).userId);
  const body = bodySchema.safeParse(await readQaJson(request));
  function audit(outcome: string, level: 'info' | 'warn' = 'warn') {
    if (principal.kind === 'github-ci')
      auditCi(
        'grant-upskii-class',
        principal.claims,
        { userId: userId.data, ...body.data, outcome },
        level
      );
  }

  if (!userId.success || !body.success) {
    audit('invalid');
    return qaJson({ error: 'Invalid QA class grant request' }, 400);
  }
  const tuple = { ...body.data, tuturuuuUserId: userId.data };
  try {
    if (principal.kind === 'github-ci') {
      const refused = await admitCiTarget(admin, userId.data, operator.id);
      if (refused) {
        audit(refused.reason);
        return qaJson(ciRefusalBody(refused), refused.status);
      }
    }

    const privateDb = admin.schema('private') as unknown as {
      from(table: 'upskii_qa_live_class_grants'): GrantTable;
    };
    const grants = privateDb.from('upskii_qa_live_class_grants');
    async function readGrant() {
      const saved = await grants
        .select('class_id, link_id, expires_at')
        .eq('operation_id', tuple.operationId)
        .maybeSingle();
      if (saved.error) throw new Error('QA class grant read failed');
      return saved.data == null ? null : storedGrantSchema.parse(saved.data);
    }
    function matches(grant: z.infer<typeof storedGrantSchema>) {
      return grant.class_id === tuple.classId && grant.link_id === tuple.linkId;
    }
    function conflict() {
      audit('conflict');
      return qaJson({ error: 'QA class grant operation conflict' }, 409);
    }

    const existing = await readGrant();
    if (
      existing &&
      (!matches(existing) || Date.parse(existing.expires_at) <= Date.now())
    )
      return conflict();

    const expiry = await requestUpskiiQaProof(admin, tuple);
    if (expiry === null || expiry <= Date.now()) {
      audit('proof_refused');
      return qaJson({ error: 'QA class proof refused' }, 403);
    }

    const expiresAt = new Date(expiry).toISOString();
    if (!existing) {
      const result = await grants.upsert(
        {
          operation_id: tuple.operationId,
          class_id: tuple.classId,
          link_id: tuple.linkId,
          expires_at: expiresAt,
        },
        { ignoreDuplicates: true, onConflict: 'operation_id' }
      );
      if (result.error) throw new Error('QA class grant insert failed');
    }
    const shortened = await grants
      .update({ expires_at: expiresAt })
      .eq('operation_id', tuple.operationId)
      .eq('class_id', tuple.classId)
      .eq('link_id', tuple.linkId)
      .gt('expires_at', expiresAt);
    if (shortened.error) throw new Error('QA class grant update failed');

    const saved = await readGrant();
    if (!saved || !matches(saved)) return conflict();
    const savedExpiry = Date.parse(saved.expires_at);
    if (!(savedExpiry > Date.now() && savedExpiry <= expiry)) return conflict();

    audit('granted', 'info');
    return qaJson(
      { ...tuple, expiresAt: new Date(savedExpiry).toISOString() },
      200
    );
  } catch {
    audit('error');
    return qaJson({ error: 'QA class grant unavailable' }, 503);
  }
}
