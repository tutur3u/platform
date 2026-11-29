import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { verifyRealtimePayload } from '@tuturuuu/realtime/core/token';
import {
  docsServiceSchema,
  richTextDocumentContent,
} from '@tuturuuu/realtime/documents/server';
import type { postgresFixture } from './postgres';

export function platformFixture({
  db,
  serviceSecret,
  failureDocument,
  publishCalls,
  onStop,
  holdCheckpoint,
}: {
  db: ReturnType<typeof postgresFixture>;
  serviceSecret: string;
  failureDocument: string;
  publishCalls: { document: string; at: number; status?: number }[];
  onStop: () => void;
  holdCheckpoint: (release: () => void) => void;
}) {
  const now = () => Math.floor(Date.now() / 1000);
  return Bun.serve({
    hostname: '127.0.0.1',
    port: 8795,
    async fetch(request) {
      const authorization = request.headers.get('Authorization') ?? '';
      const ticket = docsServiceSchema.parse(
        verifyRealtimePayload(authorization.slice(7), serviceSecret)
      );
      assert(ticket.exp > now());
      const scope = {
        workspace: ticket.workspace,
        document: ticket.document,
        epoch: ticket.epoch,
      };
      const vars = scope;
      if (ticket.operation === 'stop') {
        if (ticket.recovery) {
          if (request.headers.get('x-docs-cursor') === '-1') {
            db.run(
              `set role service_role;
              select private.docs_realtime_stop(:'workspace', :'document', :'epoch', -1);`,
              vars
            );
            return new Response(null, { status: 204 });
          }
          const bytes = new Uint8Array(await request.arrayBuffer());
          db.run(
            `set role service_role;
            select private.docs_realtime_stop(:'workspace', :'document', :'epoch', :'cursor', :'hash', :'content');`,
            {
              ...vars,
              cursor: request.headers.get('x-docs-cursor')!,
              hash: createHash('sha256').update(bytes).digest('hex'),
              content: JSON.stringify(richTextDocumentContent(bytes)),
            }
          );
          return new Response(null, { status: 204 });
        }
        onStop();
        db.run(
          `set role service_role;
          select private.docs_realtime_stop(:'workspace', :'document', :'epoch');`,
          vars
        );
        return new Response(null, { status: 204 });
      }
      assert.equal(ticket.operation, 'publish');
      const call: (typeof publishCalls)[number] = {
        document: ticket.document,
        at: Date.now(),
      };
      publishCalls.push(call);
      if (ticket.document === failureDocument) {
        call.status = 503;
        return new Response(null, { status: 503 });
      }
      const bytes = new Uint8Array(await request.arrayBuffer());
      const hash = createHash('sha256').update(bytes).digest('hex');
      const content = JSON.stringify(richTextDocumentContent(bytes));
      const cursor = request.headers.get('x-docs-cursor')!;
      const gate = Promise.withResolvers<void>();
      if (cursor !== '1') {
        holdCheckpoint(gate.resolve);
        await gate.promise;
      }
      const result = db.query(
        `set role service_role;
        select private.docs_realtime_publish(:'workspace', :'document', :'epoch', :'cursor', :'hash', :'content');`,
        { ...vars, cursor, hash, content }
      );
      call.status = result.exitCode === 0 ? 204 : 409;
      if (cursor === '1')
        assert.equal(result.exitCode, 0, result.stderr.toString());
      else assert.match(result.stderr.toString(), /Stale room checkpoint/);
      return new Response(null, { status: call.status });
    },
  });
}
