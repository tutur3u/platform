import type { SupabaseClient } from '@tuturuuu/supabase';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildMiraContext } from './context-builder';
import { decryptEventsForTools } from './executors/helpers/encryption';

vi.mock('./executors/helpers/encryption', () => ({
  decryptEventsForTools: vi.fn(async (events: unknown[]) => events),
}));

const memories = vi.hoisted(() => vi.fn().mockResolvedValue(''));
vi.mock('../memory', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../memory')>()),
  buildAiMemoryContext: memories,
}));

const WS_ID = '00000000-0000-4000-8000-000000000001';

class ContextBuilderSupabaseMock {
  public gate: Promise<void> | null = null;
  /** The `workspaces` row the task-read rule sees for WS_ID. */
  public workspace: { personal: boolean; creator_id: string } | null = {
    personal: false,
    creator_id: 'user-9',
  };
  /** The caller's `workspace_members` row in WS_ID. */
  public membership: { user_id: string } | null = { user_id: 'user-1' };
  public failingTable: string | null = null;
  /** Answers with an error, where `failingTable` throws. */
  public unreadableTable: string | null = null;
  public readonly started: string[] = [];

  constructor(
    private readonly soul: {
      name: string;
      personality: string;
      tone: string;
      chat_tone: string;
    } | null = null
  ) {}
  public readonly queriedTables: string[] = [];

  schema(_schema: string) {
    return this;
  }

  from(table: string) {
    this.queriedTables.push(table);

    const respond = async () => {
      this.started.push(table);
      await this.gate;
      if (this.failingTable === table) throw new Error(`${table} failed`);
      if (this.unreadableTable === table)
        return { data: null, error: { code: '57014' } };
      switch (table) {
        case 'mira_soul':
          return { data: this.soul, error: null };
        case 'workspace_calendar_events':
          return {
            data: [
              {
                title: 'Planning',
                start_at: '2026-03-13T08:00:00.000Z',
                end_at: '2026-03-13T09:00:00.000Z',
                location: 'Room 1',
              },
            ],
            error: null,
          };
        case 'workspace_wallets':
          return {
            data: [
              { id: 'main', name: 'Main', currency: 'USD', balance: 120 },
              { id: 'till', name: 'Till', currency: 'USD', balance: 45 },
            ],
            error: null,
          };
        case 'wallet_transactions':
          return { data: [{ wallet_id: 'main' }], error: null };
        case 'mira_memories':
          return { data: [], error: null };
        case 'workspaces':
          return { data: this.workspace, error: null };
        case 'workspace_members':
          return { data: this.membership, error: null };
        default:
          return { data: null, error: null };
      }
    };

    const makeBuilder = () =>
      Object.assign(
        Promise.resolve().then(() => respond()),
        {
          select: () => makeBuilder(),
          eq: () => makeBuilder(),
          gte: () => makeBuilder(),
          in: () => makeBuilder(),
          lte: () => makeBuilder(),
          order: () => makeBuilder(),
          limit: () => makeBuilder(),
          range: () => makeBuilder(),
          maybeSingle: async () => {
            const result = await respond();
            return {
              data: !Array.isArray(result.data) ? result.data : null,
              error: result.error,
            };
          },
        }
      );

    return makeBuilder();
  }

  public readonly rpcCalls: string[] = [];

  async rpc(name: string) {
    this.rpcCalls.push(name);
    this.started.push(name);
    await this.gate;
    if (this.failingTable === name) throw new Error(`${name} failed`);
    if (name !== 'get_user_accessible_tasks') {
      return { data: null, error: null };
    }

    return {
      data: [
        {
          task_id: 'task-1',
          task_name: 'Finish docs',
          task_priority: 'high',
          task_end_date: '2026-03-13T12:00:00.000Z',
          task_completed_at: null,
          task_closed_at: null,
        },
      ],
      error: null,
    };
  }
}

const allowAll = () => false;

function buildFor(
  latestUserMessage: string | null | undefined,
  supabase = new ContextBuilderSupabaseMock()
) {
  return {
    supabase,
    result: buildMiraContext({
      latestUserMessage,
      supabase: supabase as unknown as SupabaseClient,
      timezone: 'UTC',
      userId: 'user-1',
      withoutPermission: allowAll,
      wsId: WS_ID,
    }),
  };
}

describe('buildMiraContext', () => {
  beforeEach(() => {
    memories.mockReset();
    memories.mockResolvedValue('');
  });

  it('loads speaking preferences from persisted personality and scoped memories', async () => {
    memories.mockResolvedValueOnce(
      '## User Memories\n- Speak slowly with a Southern Vietnamese accent.'
    );
    const result = await buildMiraContext({
      supabase: new ContextBuilderSupabaseMock({
        name: 'Chachipiki',
        personality: 'Speak Vietnamese with a warm voice.',
        tone: 'warm',
        chat_tone: 'detailed',
      }) as unknown as SupabaseClient,
      userId: 'user-1',
      wsId: WS_ID,
      withoutPermission: () => true,
    });
    expect(result.contextString).toContain('Your name is Chachipiki.');
    expect(result.contextString).toContain(
      'Speak Vietnamese with a warm voice.'
    );
    expect(result.contextString).toContain(
      'Speak slowly with a Southern Vietnamese accent.'
    );
    expect(result.soul).toMatchObject({
      name: 'Chachipiki',
      tone: 'warm',
      chat_tone: 'detailed',
    });
    expect(memories).toHaveBeenCalledWith(
      expect.objectContaining({
        scope: expect.objectContaining({
          userId: 'user-1',
          wsId: WS_ID,
        }),
      })
    );
  });

  it('omits calendar and finance context when the user lacks those permissions', async () => {
    const supabase =
      new ContextBuilderSupabaseMock() as unknown as SupabaseClient;

    const result = await buildMiraContext({
      userId: 'user-1',
      wsId: WS_ID,
      supabase,
      timezone: 'UTC',
      withoutPermission: (permission) =>
        permission === 'manage_calendar' || permission === 'manage_finance',
    });

    expect(result.contextString).toContain('## Tasks');
    expect(result.contextString).not.toContain('## Calendar');
    expect(result.contextString).not.toContain('## Wallets');
    expect(
      (supabase as unknown as ContextBuilderSupabaseMock).queriedTables
    ).not.toContain('workspace_calendar_events');
    expect(
      (supabase as unknown as ContextBuilderSupabaseMock).queriedTables
    ).not.toContain('workspace_wallets');
  });

  it('keeps identity but skips memory and domain queries for a greeting', async () => {
    const { result, supabase } = buildFor(
      'hi Mira!',
      new ContextBuilderSupabaseMock({
        name: 'Chachipiki',
        personality: 'Patient tutor',
        tone: 'warm',
        chat_tone: 'brief',
      })
    );
    const context = await result;

    expect(memories).not.toHaveBeenCalled();
    expect(supabase.rpcCalls).toEqual([]);
    expect(supabase.queriedTables).toEqual(['mira_soul']);
    expect(context.contextString).toContain('Your name is Chachipiki.');
    expect(context.contextString).toContain('Current time:');
    expect(context.contextString).toContain(
      '## Not Preloaded\ntasks, calendar events, wallets, saved memories (use recall).'
    );
    expect(context.timings.map((timing) => timing.name)).toEqual([
      'soul',
      'total',
    ]);
  });

  it('never advertises deferred sections the user cannot read', async () => {
    const supabase = new ContextBuilderSupabaseMock();
    const context = await buildMiraContext({
      latestUserMessage: 'thanks',
      supabase: supabase as unknown as SupabaseClient,
      userId: 'user-1',
      withoutPermission: (permission) =>
        permission === 'manage_calendar' || permission === 'manage_finance',
      wsId: WS_ID,
    });
    expect(context.contextString).toContain(
      '## Not Preloaded\ntasks, saved memories (use recall).'
    );
  });

  it.each([
    ['my tasks', ['## Tasks'], ['## Calendar', '## Wallets']],
    [
      "what's on my calendar tomorrow?",
      ['## Tasks', '## Calendar'],
      ['## Wallets'],
    ],
    ['what is my wallet balance', ['## Wallets'], ['## Tasks', '## Calendar']],
    [
      'switch to the Marketing workspace',
      ['## Tasks', '## Calendar', '## Wallets'],
      ['## Not Preloaded'],
    ],
  ])(
    'loads the blocks the turn %j needs and keeps memories',
    async (message, present, absent) => {
      const { result } = buildFor(message);
      const context = await result;
      for (const heading of present) {
        expect(context.contextString).toContain(heading);
      }
      for (const heading of absent) {
        expect(context.contextString).not.toContain(heading);
      }
      expect(memories).toHaveBeenCalledTimes(1);
    }
  );

  it('loads every section when no turn text is supplied', async () => {
    const { result, supabase } = buildFor(undefined);
    const context = await result;
    expect(context.contextString).toContain('## Tasks');
    expect(context.contextString).toContain('## Calendar');
    expect(context.contextString).toContain('## Wallets');
    expect(context.contextString).not.toContain('## Not Preloaded');
    expect(memories).toHaveBeenCalledTimes(1);
    expect(supabase.rpcCalls).toEqual(['get_user_accessible_tasks']);
    expect(context.timings.map((timing) => timing.name).sort()).toEqual([
      'calendar',
      'finance',
      'memories',
      'soul',
      'tasks',
      'total',
    ]);
    for (const timing of context.timings) {
      expect(Object.keys(timing).sort()).toEqual(['ms', 'name']);
      expect(timing.ms).toBeGreaterThanOrEqual(0);
    }
  });

  it('shows the decrypted title and place of an encrypted event', async () => {
    vi.mocked(decryptEventsForTools).mockImplementationOnce(async (events) =>
      events.map((event) => ({ ...event, title: 'Launch review' }))
    );
    const context = await buildFor("what's on my calendar tomorrow?").result;

    expect(decryptEventsForTools).toHaveBeenLastCalledWith(
      [expect.objectContaining({ title: 'Planning' })],
      WS_ID
    );
    expect(context.contextString).toMatch(
      /08:00.+–09:00.+: Launch review @ Room 1$/mu
    );
  });

  it('shows only busy and the time when an event cannot be read', async () => {
    vi.mocked(decryptEventsForTools).mockImplementationOnce(async (events) =>
      events.map((event) => ({ ...event, encryption_unavailable: true }))
    );
    const context = await buildFor("what's on my calendar tomorrow?").result;

    expect(context.contextString).toMatch(/08:00.+–09:00.+: busy$/mu);
    expect(context.contextString).not.toContain('Planning');
    expect(context.contextString).not.toContain('Room 1');
  });

  it('starts every needed source before any of them settles', async () => {
    const supabase = new ContextBuilderSupabaseMock();
    let release!: () => void;
    supabase.gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    memories.mockImplementation(async () => {
      supabase.started.push('memories');
      await supabase.gate;
      return '';
    });

    const { result } = buildFor('catch me up', supabase);
    await new Promise((resolve) => setTimeout(resolve, 0));
    // Each chained mock builder resolves eagerly, so compare distinct sources.
    // The tasks stage starts with its workspace access check.
    expect([...new Set(supabase.started)].sort()).toEqual([
      'memories',
      'mira_soul',
      'workspace_calendar_events',
      'workspace_wallets',
      'workspaces',
    ]);

    release();
    await expect(result).resolves.toMatchObject({ isFirstInteraction: true });
  });

  it('fails closed when the memory branch rejects', async () => {
    memories.mockRejectedValueOnce(new Error('memory settings unavailable'));
    const { result } = buildFor('what do you remember about me?');
    await expect(result).rejects.toThrow('memory settings unavailable');
  });

  it('fails closed when a needed domain query rejects', async () => {
    const supabase = new ContextBuilderSupabaseMock();
    supabase.failingTable = 'get_user_accessible_tasks';
    const { result } = buildFor('my tasks', supabase);
    await expect(result).rejects.toThrow('get_user_accessible_tasks failed');
  });

  it('does not touch a failing source the turn does not need', async () => {
    const supabase = new ContextBuilderSupabaseMock();
    supabase.failingTable = 'workspace_wallets';
    memories.mockRejectedValueOnce(new Error('unused'));
    const { result } = buildFor('hello', supabase);
    await expect(result).resolves.toMatchObject({ isFirstInteraction: true });
    memories.mockReset();
  });

  describe('wallet with a confidential amount', () => {
    const walletContext = async (
      missing: string[] | undefined,
      supabase = new ContextBuilderSupabaseMock()
    ) =>
      (
        await buildMiraContext({
          latestUserMessage: 'what is my wallet balance',
          supabase: supabase as unknown as SupabaseClient,
          userId: 'user-1',
          withoutPermission:
            missing && ((permission) => missing.includes(permission)),
          wsId: WS_ID,
        })
      ).contextString;

    it('gives its balance to a member who may see it', async () => {
      expect(await walletContext([])).toContain(
        '- Main: 120 USD\n- Till: 45 USD'
      );
    });

    it.each([[['view_confidential_amount']], [undefined]])(
      'says it is hidden without the permission (%j)',
      async (missing) => {
        const context = await walletContext(missing);
        expect(context).toContain(
          '- Main: balance hidden from this user, USD\n- Till: 45 USD'
        );
        expect(context).not.toContain('120');
      }
    );

    it('has no wallets when that cannot be checked, or for a guest', async () => {
      const supabase = new ContextBuilderSupabaseMock();
      supabase.unreadableTable = 'wallet_transactions';

      for (const context of [
        await walletContext(['view_confidential_amount'], supabase),
        await walletContext(['manage_finance', 'view_confidential_amount']),
      ]) {
        expect(context).not.toMatch(/Main|Till|120/u);
      }
    });
  });

  it("skips the task RPC for another user's personal workspace despite a member row", async () => {
    const supabase = new ContextBuilderSupabaseMock();
    supabase.workspace = { personal: true, creator_id: 'user-2' };
    const { result } = buildFor('my tasks', supabase);
    const context = await result;

    expect(supabase.rpcCalls).toEqual([]);
    expect(supabase.queriedTables).toContain('workspaces');
    expect(context.contextString).not.toContain('Finish docs');
  });

  it('skips the task RPC for a shared workspace the caller is not a member of', async () => {
    const supabase = new ContextBuilderSupabaseMock();
    supabase.membership = null;
    const { result } = buildFor('my tasks', supabase);
    const context = await result;

    expect(supabase.rpcCalls).toEqual([]);
    expect(context.contextString).not.toContain('Finish docs');
  });

  it("loads tasks from the caller's own personal workspace", async () => {
    const supabase = new ContextBuilderSupabaseMock();
    supabase.workspace = { personal: true, creator_id: 'user-1' };
    supabase.membership = null;
    const { result } = buildFor('my tasks', supabase);
    const context = await result;

    expect(supabase.rpcCalls).toEqual(['get_user_accessible_tasks']);
    expect(context.contextString).toContain('Finish docs');
  });
});
