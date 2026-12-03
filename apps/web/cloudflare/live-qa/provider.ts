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

function hasModelRefusal(event: CloseEvent) {
  if (event.code !== 1007 && event.code !== 1008) return false;
  const reason = event.reason.slice(0, 512).toLowerCase();
  if (
    /unauthenticated|(?:key|token).*(?:invalid|expired)|invalid (?:access )?token/.test(
      reason
    )
  )
    return false;
  return /\b(?:model|(?:models\/)?gemini-(?:4-live|3\.8-live)) (?:(?:is|was) )?(?:not (?:found|supported|available|allowed|permitted|enabled)|unavailable|unsupported)\b|\b(?:unknown|unsupported|unavailable) model(?=$|[.!?,:;])|\b(?:permission[_ ]denied|access denied) (?:for|to) (?:(?:the|this|requested) )?model(?=$|[.!?,:;])/.test(
    reason
  );
}

type ProviderSetup =
  | { status: 'ready'; socket: WebSocket }
  | { status: 'model_denied' }
  | { status: 'empty_failure' }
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
    if (response.status !== 101) {
      await response.body?.cancel().catch(() => undefined);
      return { status: 'empty_failure' };
    }
    upstream = response.webSocket ?? undefined;
    if (!upstream) return { status: 'failed' };
    const socket = upstream;
    socket.binaryType = 'arraybuffer';
    socket.accept();
    return await new Promise<ProviderSetup>((resolve) => {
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
          status: hasModelRefusal(event) ? 'model_denied' : 'empty_failure',
        });
      }

      function message(event: MessageEvent) {
        try {
          const text =
            typeof event.data === 'string'
              ? event.data
              : new TextDecoder().decode(event.data);
          const payload = JSON.parse(text);
          if (
            payload.serverContent ||
            payload.toolCall ||
            payload.usageMetadata
          )
            return failed();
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
