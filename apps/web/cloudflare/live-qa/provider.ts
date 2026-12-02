import { GEMINI_LIVE_API_VERSION } from '../../src/lib/live/api-version';
import {
  type DashboardRelayPreparation,
  relaySetupTimeoutMs,
} from '../../src/lib/live/dashboard-relay-protocol';

function closeQuietly(socket: WebSocket) {
  try {
    socket.close(1000);
  } catch {}
}

function hasModelRefusal(
  event: CloseEvent,
  model: DashboardRelayPreparation['model']
) {
  if (event.code !== 1007 && event.code !== 1008) return false;
  const reason = event.reason.slice(0, 512).toLowerCase();
  if (
    /unauthenticated|(?:key|token).*(?:invalid|expired)|invalid (?:access )?token/.test(
      reason
    )
  )
    return false;
  return (
    reason.includes(model) ||
    /model.{0,80}(?:not found|not supported|not available|unavailable|not allowed)|(?:unknown|unsupported) model|permission[_ ]denied|(?:account|key|api|billing|pricing|access) tier|model quota|resource[_ ]exhausted/.test(
      reason
    )
  );
}

type ProviderSetup =
  | { status: 'ready'; socket: WebSocket }
  | { status: 'model_denied' }
  | { status: 'failed' };

export async function establishProvider({
  model,
  token,
}: DashboardRelayPreparation): Promise<ProviderSetup> {
  const endpoint = new URL(
    `https://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.${GEMINI_LIVE_API_VERSION}.GenerativeService.BidiGenerateContentConstrained`
  );
  endpoint.searchParams.set('access_token', token);
  let upstream: WebSocket | undefined;
  try {
    const response = await fetch(endpoint, {
      headers: { Upgrade: 'websocket' },
      redirect: 'manual',
      signal: AbortSignal.timeout(relaySetupTimeoutMs / 2),
    });
    if (response.status !== 101) return { status: 'failed' };
    upstream = response.webSocket ?? undefined;
    if (!upstream) return { status: 'failed' };
    const socket = upstream;
    socket.binaryType = 'arraybuffer';
    socket.accept();
    return await new Promise<ProviderSetup>((resolve) => {
      let sawOutput = false;
      const timer = setTimeout(
        () => finish({ status: 'failed' }),
        relaySetupTimeoutMs / 2
      );

      function finish(result: ProviderSetup) {
        clearTimeout(timer);
        socket.removeEventListener('message', message);
        socket.removeEventListener('close', closed);
        if (result.status !== 'ready') closeQuietly(socket);
        resolve(result);
      }

      function failed() {
        finish({ status: 'failed' });
      }

      function closed(event: CloseEvent) {
        finish({
          status:
            !sawOutput && hasModelRefusal(event, model)
              ? 'model_denied'
              : 'failed',
        });
      }

      function message(event: MessageEvent) {
        try {
          const text =
            typeof event.data === 'string'
              ? event.data
              : new TextDecoder().decode(event.data);
          const payload = JSON.parse(text);
          sawOutput ||= Boolean(
            payload.serverContent || payload.toolCall || payload.usageMetadata
          );
          if (sawOutput) return failed();
          if (payload.setupComplete) finish({ status: 'ready', socket });
        } catch {
          failed();
        }
      }

      socket.addEventListener('message', message);
      socket.addEventListener('close', closed);
      try {
        socket.send(JSON.stringify({ setup: { model: `models/${model}` } }));
      } catch {
        failed();
      }
    });
  } catch {
    if (upstream) closeQuietly(upstream);
    return { status: 'failed' };
  }
}
