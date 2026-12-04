import type {
  DurableObjectNamespace,
  DurableObjectStorage,
} from '@cloudflare/workers-types';
import type { LiveContextTurn } from '../../features/live-assistant/context';
import type {
  LiveMemory,
  LiveSessionClaims,
} from '../../features/live-assistant/contracts';
import { liveMemorySchema } from '../../features/live-assistant/contracts';
import type { MeetAiProviderBrokerBinding } from '@tuturuuu/utils/workspace-secrets/ai-provider-protocol';

export interface LiveEnvironment {
  AI_BYOK_ENABLED?: string;
  AI_PROVIDER_BROKER?: MeetAiProviderBrokerBinding;
  MEET_LIVE: DurableObjectNamespace;
  MEET_REALTIME_TOKEN_SECRET: string;
  GOOGLE_GENERATIVE_AI_API_KEY: string;
  NEXT_PUBLIC_SUPABASE_URL: string;
  SUPABASE_SECRET_KEY: string;
  NEXT_PUBLIC_APP_URL: string;
  PARLEY_APP_URL?: string;
  MEET_REALTIME_URL: string;
  /** Server-only Meet AI controls; absent = deny. */
  MEET_AI_DISABLED?: string;
  MEET_UX_V2?: string;
  MEET_MIRA_SEARCH_ENABLED?: string;
  MEET_AI_DISABLED_WORKSPACE_IDS?: string;
  MEET_AI_PROTECTED_WORKSPACE_IDS?: string;
  /** Shared with Meet hosting: only `true` admits paid Personal tiers to Mira. */
  MEET_PAID_TIER_HOSTING_ENABLED?: string;
}
export class LiveDatabaseError extends Error {
  constructor(readonly status: number) {
    super(`live_database_${status}`);
  }
}

type DatabaseRequest = {
  method?: string;
  body?: unknown;
  schema?: 'public' | 'private';
  prefer?: string;
};

export function liveDatabase<T>(
  env: LiveEnvironment,
  path: string,
  init?: DatabaseRequest
) {
  return liveSupabase<T>(env, `/rest/v1/${path}`, init);
}

export function liveAuthUser(env: LiveEnvironment, userId: string) {
  return liveSupabase<unknown>(
    env,
    `/auth/v1/admin/users/${encodeURIComponent(userId)}`
  );
}

/** All calls are server-only. Never include response bodies in runtime logs. */
async function liveSupabase<T>(
  env: LiveEnvironment,
  path: string,
  init?: DatabaseRequest
): Promise<T> {
  const url = new URL(path, env.NEXT_PUBLIC_SUPABASE_URL);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:'))
    throw new Error('live_database_tls_required');
  const response = await fetch(url, {
    // Reject redirects through the status check without forwarding credentials.
    // workerd supports manual/follow, but throws for redirect: 'error'.
    redirect: 'manual',
    cache: 'no-store',
    method: init?.method ?? 'GET',
    headers: {
      apikey: env.SUPABASE_SECRET_KEY,
      Authorization: `Bearer ${env.SUPABASE_SECRET_KEY}`,
      'Content-Type': 'application/json',
      'Content-Profile': init?.schema ?? 'public',
      'Accept-Profile': init?.schema ?? 'public',
      ...(init?.prefer ? { Prefer: init.prefer } : {}),
    },
    body: init?.body ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new LiveDatabaseError(response.status);
  return response.status === 204
    ? (undefined as T)
    : ((await response.json()) as T);
}

export async function readLiveMemory(
  env: LiveEnvironment,
  claims: LiveSessionClaims
) {
  if (claims.mode !== 'personal')
    return { enabled: false, memories: [] as LiveMemory[] };
  const preferences = await liveDatabase<Array<{ memory_enabled: boolean }>>(
    env,
    `meet_ai_user_preferences?user_id=eq.${claims.ownerId}&select=memory_enabled`
  );
  if (preferences[0]?.memory_enabled !== true)
    return { enabled: false, memories: [] as LiveMemory[] };
  const memories = await liveDatabase<unknown[]>(
    env,
    `meet_ai_memories?user_id=eq.${claims.ownerId}&select=id,content,category,created_at&order=created_at.desc,id.desc&limit=100`
  );
  return {
    enabled: true,
    memories: memories.map((item) => liveMemorySchema.parse(item)).reverse(),
  };
}

/** Sequential archive keys support bounded paging without loading the entire call. */
export class LiveTurnArchive {
  constructor(private readonly storage: DurableObjectStorage) {}
  async append(turn: LiveContextTurn) {
    return this.storage.transaction(async (txn) => {
      const sequence = ((await txn.get<number>('archive:sequence')) ?? 0) + 1;
      await txn.put(`turn:${String(sequence).padStart(12, '0')}`, {
        ...turn,
        sequence,
      });
      await txn.put('archive:sequence', sequence);
      return sequence;
    });
  }
  async recent(userText = '', modelText = '') {
    const page = await this.storage.list<LiveContextTurn>({
      prefix: 'turn:',
      reverse: true,
      limit: 40,
    });
    const turns = [...page.values()].reverse();
    for (const [role, text] of [
      ['user', userText],
      ['assistant', modelText],
    ] as const)
      if (text.trim())
        turns.push({
          role,
          text: text.slice(-8000),
          at: new Date().toISOString(),
        });
    return turns.slice(-40);
  }
  async search(query: string, before?: string) {
    const terms = query
      .toLocaleLowerCase()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 8);
    const page = await this.storage.list<LiveContextTurn>({
      prefix: 'turn:',
      reverse: true,
      limit: 200,
      ...(before ? { end: before } : {}),
    });
    const matches = [...page].filter(([, turn]) =>
      terms.every((term) => turn.text.toLocaleLowerCase().includes(term))
    );
    return {
      turns: matches
        .slice(0, 12)
        .map(([cursor, turn]) => ({ cursor, ...turn })),
      nextCursor: page.size === 200 ? [...page.keys()].at(-1) : null,
    };
  }
}
