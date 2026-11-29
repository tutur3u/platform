import { verifyRealtimePayload } from '@tuturuuu/realtime/core/token';
import {
  DOCS_TICKET_SECONDS,
  docsPilotDocuments,
  docsRoomKey,
  docsScopeSchema,
  docsTicketSchema,
} from '@tuturuuu/realtime/documents/server';
import { docsSecretsAreDistinct, type Env, readServiceTicket } from './service';

export { DocsRoom } from './room';

export default {
  async fetch(request: Request, env: Env) {
    if (!docsSecretsAreDistinct(env))
      return new Response(null, { status: 503 });
    const url = new URL(request.url);
    const [, operation, workspace, document, epoch, extra] =
      url.pathname.split('/');
    if (extra !== undefined) return new Response(null, { status: 404 });
    const scope = docsScopeSchema.safeParse({ workspace, document, epoch });
    if (!scope.success) return new Response(null, { status: 404 });
    if (
      operation === 'stop' ||
      operation === 'snapshot' ||
      operation === 'recover'
    ) {
      const ticket = readServiceTicket(request, env.DOCS_REALTIME_STOP_SECRET);
      if (
        request.method !== 'POST' ||
        ticket?.operation !== operation ||
        docsRoomKey(ticket) !== docsRoomKey(scope.data)
      )
        return new Response(null, { status: 401 });
    } else {
      // Authenticate before revealing whether the pilot or document is open.
      const pilotOpen =
        env.DOCS_REALTIME_ENABLED === 'true' &&
        docsPilotDocuments(env.DOCS_REALTIME_DOCUMENT_IDS).has(
          scope.data.document
        );
      if (operation === 'initialize') {
        const ticket = readServiceTicket(
          request,
          env.DOCS_REALTIME_SERVICE_SECRET
        );
        if (
          request.method !== 'POST' ||
          ticket?.operation !== 'initialize' ||
          docsRoomKey(ticket) !== docsRoomKey(scope.data)
        )
          return new Response(null, { status: 401 });
        if (!pilotOpen) return new Response(null, { status: 404 });
      } else if (operation === 'socket') {
        if (
          request.method !== 'GET' ||
          request.headers.get('Upgrade') !== 'websocket'
        )
          return new Response(null, { status: 426 });
        if (
          !env.DOCS_REALTIME_TICKET_SECRET?.trim() ||
          !env.DOCS_REALTIME_ORIGIN ||
          request.headers.get('Origin') !== env.DOCS_REALTIME_ORIGIN
        )
          return new Response(null, { status: 403 });
        const ticket = docsTicketSchema.safeParse(
          verifyRealtimePayload(
            url.searchParams.get('token') ?? '',
            env.DOCS_REALTIME_TICKET_SECRET
          )
        );
        const now = Date.now() / 1000;
        if (
          !ticket.success ||
          ticket.data.exp <= now ||
          ticket.data.exp > now + DOCS_TICKET_SECONDS ||
          docsRoomKey(ticket.data) !== docsRoomKey(scope.data)
        )
          return new Response(null, { status: 401 });
        if (!pilotOpen) return new Response(null, { status: 404 });
        const headers = new Headers({
          Upgrade: 'websocket',
          'x-docs-ticket': JSON.stringify(ticket.data),
        });
        return env.DOCS_ROOM.get(
          env.DOCS_ROOM.idFromName(docsRoomKey(scope.data))
        ).fetch(
          new Request(`https://docs-room/socket/${docsRoomKey(scope.data)}`, {
            headers,
          })
        );
      } else return new Response(null, { status: 404 });
    }
    const room = env.DOCS_ROOM.get(
      env.DOCS_ROOM.idFromName(docsRoomKey(scope.data))
    );
    return room.fetch(
      new Request(`https://docs-room/${operation}/${docsRoomKey(scope.data)}`, {
        method: 'POST',
        headers: {
          'x-docs-expiry': request.headers.get('x-docs-expiry') ?? '',
        },
        body: operation === 'initialize' ? request.body : null,
      })
    );
  },
} satisfies ExportedHandler<Env>;
