import { check } from './byok-live-fixtures';

export const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

export function loopback(raw: string | undefined) {
  const url = raw ? URL.parse(raw) : null;
  check(
    url &&
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      ['127.0.0.1', '[::1]'].includes(url.hostname) &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash,
    'BYOK app verification requires an isolated loopback deployment'
  );
  return url.href.replace(/\/$/u, '');
}

export function meetLiveSetup(meet: string, token: string) {
  const url = new URL(`${meet}/live-connect`);
  const origin = url.origin;
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  check(/^[\w.-]+$/u.test(token), 'Invalid Meet Live ticket shape');
  // Node's WebSocket accepts headers through its second-argument options.
  const Socket = WebSocket as unknown as new (
    url: URL,
    options: { protocols: string[]; headers: Record<string, string> }
  ) => WebSocket;
  const socket = new Socket(url, {
    protocols: ['meet-live', `auth.${token}`],
    headers: { origin },
  });
  return new Promise<WebSocket>((resolve, reject) => {
    let connecting = false;
    const timeout = setTimeout(failed, 25_000);
    function failed() {
      clearTimeout(timeout);
      socket.close();
      reject(new Error('Meet Live provider setup was not confirmed'));
    }
    socket.addEventListener('error', failed, { once: true });
    socket.addEventListener('close', failed, { once: true });
    socket.addEventListener('message', (event) => {
      if (typeof event.data !== 'string') return;
      let frame: { type?: string; state?: string };
      try {
        frame = JSON.parse(event.data);
      } catch {
        return failed();
      }
      if (frame?.type !== 'state') return;
      if (frame.state === 'connecting') connecting = true;
      // The DO emits listening after provider.ts receives Gemini setupComplete.
      if (connecting && frame.state === 'listening') {
        clearTimeout(timeout);
        socket.removeEventListener('error', failed);
        socket.removeEventListener('close', failed);
        resolve(socket);
      } else if (frame.state === 'error' || frame.state === 'ended') {
        failed();
      }
    });
  });
}

type Row = Record<string, unknown>;

export function localLedger(
  base: string,
  secret: string,
  workspace: string,
  actor: string
) {
  async function read(table: string, query: Record<string, string>) {
    const response = await fetch(
      `${base}/rest/v1/${table}?${new URLSearchParams(query)}`,
      {
        headers: {
          'Accept-Profile': 'private',
          apikey: secret,
          authorization: `Bearer ${secret}`,
        },
        redirect: 'error',
        signal: AbortSignal.timeout(5_000),
      }
    );
    check(response.ok, `Local ledger read failed (HTTP ${response.status})`);
    const data = await response.json();
    check(Array.isArray(data), 'Local ledger response is not a row set');
    return data as Row[];
  }

  return {
    async keyRevision() {
      const rows = await read('workspace_ai_provider_keys', {
        select: 'secret_id,value_rev',
        ws_id: `eq.${workspace}`,
        provider: 'eq.google',
        status: 'eq.active',
      });
      const row = rows[0];
      check(
        rows.length === 1 &&
          typeof row?.secret_id === 'string' &&
          uuidPattern.test(row.secret_id) &&
          Number.isSafeInteger(row.value_rev),
        'Could not read the active Google credential revision'
      );
      return { id: row.secret_id, revision: Number(row.value_rev) };
    },
    async uses(feature: string, started: string) {
      return read('workspace_ai_provider_key_uses', {
        select: 'id,secret_id,value_rev',
        ws_id: `eq.${workspace}`,
        actor_user_id: `eq.${actor}`,
        provider: 'eq.google',
        feature_group: 'eq.meet',
        feature: `eq.${feature}`,
        at: `gte.${started}`,
      });
    },
    async liveReservations(started: string) {
      return read('ai_live_sessions', {
        select: 'id,reservation_id',
        billing_ws_id: `eq.${workspace}`,
        user_id: `eq.${actor}`,
        created_at: `gte.${started}`,
      });
    },
    async verifyText(
      meeting: string,
      request: string,
      credential: { id: string; revision: number } | 'managed'
    ) {
      const parent = `meet-private:${meeting}:${actor}:${request}`;
      const runs = await read('ai_studio_runs', {
        select:
          'id,status,reserved_credits,billed_credits,reservation_id,metadata',
        ws_id: `eq.${workspace}`,
        actor_id: `eq.${actor}`,
        request_id: `in.(${parent},${parent}:attempt-0,${parent}:attempt-1)`,
      });
      const run = runs[0];
      check(
        runs.length === 1 &&
          run?.status === 'succeeded' &&
          typeof run.id === 'string' &&
          uuidPattern.test(run.id),
        'Expected one settled run for the exact QA request'
      );
      const usage = await read('ai_studio_usage', {
        select: 'billed_credits',
        ws_id: `eq.${workspace}`,
        run_id: `eq.${run.id}`,
      });
      const billed = Number(run.billed_credits ?? NaN);
      const reserved = Number(run.reserved_credits ?? NaN);
      check(
        usage.length === 1 &&
          Number(usage[0]?.billed_credits ?? NaN) === billed,
        'Run and usage billing receipts differ'
      );
      const metadata = run.metadata as Record<string, unknown> | null;
      if (credential === 'managed') {
        check(
          metadata?.credentialSource === 'platform' &&
            metadata.billing === 'credits' &&
            typeof run.reservation_id === 'string' &&
            reserved > 0 &&
            billed > 0,
          'Managed control did not reserve and debit credits'
        );
        return;
      }
      check(
        metadata?.credentialSource === 'workspace' &&
          metadata.billing === 'byok' &&
          metadata.credentialRef ===
            `${credential.id}:${credential.revision}` &&
          run.reservation_id === null &&
          reserved === 0 &&
          billed === 0,
        'Workspace-key run lacks the expected revision or zero-credit settlement'
      );
    },
  };
}
