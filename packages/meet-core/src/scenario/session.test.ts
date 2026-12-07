import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const parleyDbMock = vi.hoisted(() => vi.fn());
vi.mock('../parley/database', () => ({
  parleyDatabase: parleyDbMock,
}));

import { isParleySession } from '../parley/repository';
import { buildParticipantScenarioInstructions } from './participant-prompt';
import {
  createActivityScenarioSnapshot,
  getScenarioSession,
  getScenarioSessionMode,
  isScenarioMeeting,
  ScenarioNotFoundError,
  ScenarioSessionUnavailableError,
  ScenarioSnapshotConflictError,
  scenarioPublicCard,
} from './session';

const MEETING_ID = '5e5217de-9bb3-4e20-8d99-526ad3e7e34f';
const SCENARIO_ID = '7f2a528e-3bff-40ee-bfda-5b944ad03ed8';
const USER_ID = '9b5c036d-d38d-4c12-b8e8-2e0b2b4a2691';

const SENTINEL_INSTRUCTIONS = 'SENTINEL_PRIVATE_INSTRUCTIONS_9182';
const SENTINEL_ROLE_BRIEF = 'SENTINEL_PRIVATE_ROLE_BRIEF_7364';
const SENTINEL_RUBRIC = 'SENTINEL_PRIVATE_RUBRIC_5521';
const SENTINEL_REFERENCE = 'SENTINEL_PRIVATE_REFERENCE_4410';

function makeSnapshot() {
  return {
    title: 'Supplier negotiation',
    category: 'Negotiation',
    briefing: 'Agree on delivery milestones.',
    instructions: `Follow strictly: ${SENTINEL_INSTRUCTIONS}`,
    roles: [
      {
        name: 'Buyer',
        brief: `Hidden buyer note: ${SENTINEL_ROLE_BRIEF}`,
        controller: 'human' as const,
      },
      {
        name: 'Supplier lead',
        brief: `Hidden AI brief: ${SENTINEL_REFERENCE}`,
        controller: 'ai' as const,
      },
    ],
    rubric: `Score rubric: ${SENTINEL_RUBRIC}`,
    enabled: true,
  };
}

function makeDb(handlers: {
  selectQueue?: Array<{ data: unknown; error: { code: string } | null }>;
  insertResult?: { data: unknown; error: { code: string } | null };
}) {
  const selectCalls: string[] = [];
  const insertPayloads: unknown[] = [];
  const queue = [...(handlers.selectQueue ?? [])];
  const db = {
    schema: () => ({
      from: () => ({
        select: (cols: string) => {
          selectCalls.push(cols);
          const chain: Record<string, unknown> = {};
          chain.eq = () => chain;
          chain.maybeSingle = async () =>
            queue.shift() ?? { data: null, error: null };
          return chain;
        },
        insert: (payload: unknown) => {
          insertPayloads.push(payload);
          return {
            select: () => ({
              single: async () =>
                handlers.insertResult ?? { data: null, error: null },
            }),
          };
        },
      }),
    }),
  };
  return { db: db as never, selectCalls, insertPayloads };
}

describe('scenario session access and privacy invariants (INV-01..04, INV-17)', () => {
  it.each(['42P01', 'PGRST205', '57P01'])(
    'INV-01: throws fail-closed on %s DB/schema errors across mode, session, and isParleySession',
    async (code) => {
      const { db } = makeDb({
        selectQueue: [
          { data: null, error: { code } },
          { data: null, error: { code } },
          { data: null, error: { code } },
          { data: null, error: { code } },
        ],
      });
      parleyDbMock.mockResolvedValue(db);

      await expect(
        getScenarioSessionMode(MEETING_ID, { db })
      ).rejects.toBeInstanceOf(ScenarioSessionUnavailableError);
      await expect(
        getScenarioSession(MEETING_ID, { db })
      ).rejects.toBeInstanceOf(ScenarioSessionUnavailableError);
      await expect(isScenarioMeeting(MEETING_ID, { db })).rejects.toThrow();
      await expect(isParleySession(MEETING_ID, false)).rejects.toThrow();
    }
  );

  it('INV-02: 42703 on reads falls back to dedicated; 42703 on activity write fails closed 503 with zero fallback insert', async () => {
    const readMock = makeDb({
      selectQueue: [
        { data: null, error: { code: '42703' } },
        { data: { meeting_id: MEETING_ID }, error: null },
      ],
    });
    expect(await getScenarioSessionMode(MEETING_ID, { db: readMock.db })).toBe(
      'dedicated'
    );
    expect(readMock.selectCalls).toEqual(['session_mode', 'meeting_id']);

    const fullReadMock = makeDb({
      selectQueue: [
        { data: null, error: { code: '42703' } },
        {
          data: {
            meeting_id: MEETING_ID,
            scenario_id: SCENARIO_ID,
            scenario_revision: 2,
            snapshot: makeSnapshot(),
            created_by: USER_ID,
            created_at: '2026-12-07T00:00:00.000Z',
          },
          error: null,
        },
      ],
    });
    const session = await getScenarioSession(MEETING_ID, {
      db: fullReadMock.db,
    });
    expect(session?.sessionMode).toBe('dedicated');

    const writeMock = makeDb({
      selectQueue: [
        {
          data: {
            id: SCENARIO_ID,
            revision: 3,
            ...makeSnapshot(),
          },
          error: null,
        },
      ],
      insertResult: { data: null, error: { code: '42703' } },
    });
    await expect(
      createActivityScenarioSnapshot(
        { meetingId: MEETING_ID, scenarioId: SCENARIO_ID, userId: USER_ID },
        { db: writeMock.db }
      )
    ).rejects.toBeInstanceOf(ScenarioSessionUnavailableError);
    expect(writeMock.insertPayloads).toHaveLength(1);
    expect(writeMock.insertPayloads[0]).toMatchObject({
      session_mode: 'activity',
    });
  });

  it('INV-02: 42703 fallback lookup with no legacy row returns null for mode and session', async () => {
    const modeMock = makeDb({
      selectQueue: [
        { data: null, error: { code: '42703' } },
        { data: null, error: null },
      ],
    });
    expect(
      await getScenarioSessionMode(MEETING_ID, { db: modeMock.db })
    ).toBeNull();
    expect(modeMock.selectCalls).toEqual(['session_mode', 'meeting_id']);

    const sessionMock = makeDb({
      selectQueue: [
        { data: null, error: { code: '42703' } },
        { data: null, error: null },
      ],
    });
    expect(
      await getScenarioSession(MEETING_ID, { db: sessionMock.db })
    ).toBeNull();
    expect(sessionMock.selectCalls).toHaveLength(2);
    expect(sessionMock.selectCalls[1]).not.toContain('session_mode');
  });

  it('INV-02: 42703 fallback probe errors fail closed with 503 for mode and session', async () => {
    const modeMock = makeDb({
      selectQueue: [
        { data: null, error: { code: '42703' } },
        { data: null, error: { code: '57P01' } },
      ],
    });
    const modeError = await getScenarioSessionMode(MEETING_ID, {
      db: modeMock.db,
    }).catch((error: unknown) => error);
    expect(modeError).toBeInstanceOf(ScenarioSessionUnavailableError);
    expect(modeError).toMatchObject({ status: 503 });

    const sessionMock = makeDb({
      selectQueue: [
        { data: null, error: { code: '42703' } },
        { data: null, error: { code: '42703' } },
      ],
    });
    const sessionError = await getScenarioSession(MEETING_ID, {
      db: sessionMock.db,
    }).catch((error: unknown) => error);
    expect(sessionError).toBeInstanceOf(ScenarioSessionUnavailableError);
    expect(sessionError).toMatchObject({ status: 503 });
  });

  it('INV-03: duplicate snapshot insert (23505) maps to 409 conflict and unpublished scenario maps to 404', async () => {
    const conflictMock = makeDb({
      selectQueue: [
        {
          data: { id: SCENARIO_ID, revision: 1, ...makeSnapshot() },
          error: null,
        },
      ],
      insertResult: { data: null, error: { code: '23505' } },
    });
    await expect(
      createActivityScenarioSnapshot(
        { meetingId: MEETING_ID, scenarioId: SCENARIO_ID, userId: USER_ID },
        { db: conflictMock.db }
      )
    ).rejects.toBeInstanceOf(ScenarioSnapshotConflictError);

    const missingMock = makeDb({
      selectQueue: [{ data: null, error: null }],
    });
    await expect(
      createActivityScenarioSnapshot(
        { meetingId: MEETING_ID, scenarioId: SCENARIO_ID, userId: USER_ID },
        { db: missingMock.db }
      )
    ).rejects.toBeInstanceOf(ScenarioNotFoundError);
  });

  it('INV-04: performs a fresh DB read per call with zero module-level caching', async () => {
    const mock = makeDb({
      selectQueue: [
        { data: null, error: null },
        { data: { session_mode: 'activity' }, error: null },
        { data: { session_mode: 'dedicated' }, error: null },
      ],
    });
    expect(
      await getScenarioSessionMode(MEETING_ID, { db: mock.db })
    ).toBeNull();
    expect(await getScenarioSessionMode(MEETING_ID, { db: mock.db })).toBe(
      'activity'
    );
    expect(await getScenarioSessionMode(MEETING_ID, { db: mock.db })).toBe(
      'dedicated'
    );
    expect(mock.selectCalls).toHaveLength(3);
  });

  it('INV-17: scenarioPublicCard and buildParticipantScenarioInstructions strip every private sentinel marker', () => {
    const card = scenarioPublicCard({
      revision: 4,
      snapshot: makeSnapshot(),
    });
    expect(card).toEqual({
      revision: 4,
      title: 'Supplier negotiation',
      category: 'Negotiation',
      briefing: 'Agree on delivery milestones.',
      roles: [
        { name: 'Buyer', controller: 'human' },
        { name: 'Supplier lead', controller: 'ai' },
      ],
    });
    const prompt = buildParticipantScenarioInstructions(card);
    const serialized = `${JSON.stringify(card)}\n${prompt}`;
    for (const marker of [
      SENTINEL_INSTRUCTIONS,
      SENTINEL_ROLE_BRIEF,
      SENTINEL_RUBRIC,
      SENTINEL_REFERENCE,
    ]) {
      expect(serialized).not.toContain(marker);
    }
    expect(prompt).toContain('Supplier negotiation');
    expect(prompt).toContain('Agree on delivery milestones.');
    expect(prompt).toContain('Buyer, Supplier lead');
  });

  it('accepts an empty briefing cleanly on the public card and prompt', () => {
    const card = scenarioPublicCard({
      revision: 1,
      snapshot: { ...makeSnapshot(), briefing: '' },
    });
    expect(card.briefing).toBe('');
    const prompt = buildParticipantScenarioInstructions(card);
    expect(prompt).toContain('Supplier negotiation');
    expect(prompt).not.toContain('Public briefing:');
  });
});
