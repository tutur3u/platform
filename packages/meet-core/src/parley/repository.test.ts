import { beforeEach, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({ database: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('./database', () => ({ parleyDatabase: f.database }));

import {
  getFacilitatorNotes,
  getPublishedScenario,
  isParleySession,
  listFacilitatedSessions,
} from './repository';

function query(result: unknown) {
  return {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    range: vi.fn().mockResolvedValue(result),
    maybeSingle: vi.fn().mockResolvedValue(result),
    limit: vi.fn().mockResolvedValue(result),
  };
}
beforeEach(() => vi.resetAllMocks());
it('does not read notes when the viewer is not the facilitator', async () => {
  const session = query({ data: null, error: null });
  const from = vi.fn().mockReturnValue(session);
  f.database.mockResolvedValue({ schema: () => ({ from }) });
  expect(await getFacilitatorNotes('meeting', 'other-user')).toBeNull();
  expect(session.eq).toHaveBeenCalledWith('created_by', 'other-user');
  expect(from).toHaveBeenCalledTimes(1);
});
it('fails closed when session authorization is unavailable', async () => {
  const session = query({ data: null, error: { message: 'offline' } });
  f.database.mockResolvedValue({ schema: () => ({ from: () => session }) });
  await expect(getFacilitatorNotes('meeting', 'owner')).rejects.toThrow(
    'authorization unavailable'
  );
});
it('paginates owner-scoped history and strips private instructions from summaries', async () => {
  const snapshot = {
    title: 'Synthetic',
    category: 'General',
    briefing: 'Public briefing',
    instructions: 'Private fixture',
    rubric: 'Private rubric',
    roles: [],
    enabled: true,
  };
  const rows = Array.from({ length: 21 }, (_, i) => ({
    meeting_id: String(i),
    scenario_id: 'scenario',
    scenario_revision: 2,
    snapshot,
    created_at: '2026-09-25',
  }));
  const sessions = query({ data: rows, error: null });
  f.database.mockResolvedValue({ schema: () => ({ from: () => sessions }) });
  const result = await listFacilitatedSessions('owner', 2);
  expect(sessions.eq).toHaveBeenCalledWith('created_by', 'owner');
  expect(sessions.range).toHaveBeenCalledWith(40, 60);
  expect(result.hasMore).toBe(true);
  expect(result.sessions).toHaveLength(20);
  expect(JSON.stringify(result)).not.toContain('Private');
  expect(result.sessions[0]).not.toHaveProperty('snapshot');
});

it('excludes hidden role briefs from published discovery data', async () => {
  const row = {
    id: '7e21d4f3-268a-4985-a202-ed9f78b045a8',
    title: 'Synthetic',
    category: 'General',
    briefing: 'Public',
    revision: 1,
    roles: [{ name: 'Guest', controller: 'human', brief: 'Hidden fixture' }],
  };
  const scenario = query({ data: row, error: null });
  f.database.mockResolvedValue({ schema: () => ({ from: () => scenario }) });
  const result = await getPublishedScenario(row.id);
  expect(scenario.eq).toHaveBeenCalledWith('enabled', true);
  expect(result?.roles).toEqual([
    { name: 'Guest', controller: 'human', brief: '' },
  ]);
  expect(JSON.stringify(result)).not.toContain('Hidden fixture');
});

it('paginates notes after ownership authorization and counts the whole session', async () => {
  const session = query({ data: { meeting_id: 'meeting' }, error: null });
  const notes = query({ data: [{ id: 'older-note' }], count: 45, error: null });
  const decisions = { select: vi.fn().mockReturnThis(), eq: vi.fn() };
  decisions.eq
    .mockReturnValueOnce(decisions)
    .mockResolvedValueOnce({ count: 7, error: null });
  const from = vi
    .fn()
    .mockReturnValueOnce(session)
    .mockReturnValueOnce(notes)
    .mockReturnValueOnce(decisions);
  f.database.mockResolvedValue({ schema: () => ({ from }) });
  const result = await getFacilitatorNotes('meeting', 'owner', 1);
  expect(notes.range).toHaveBeenCalledWith(20, 39);
  expect(notes.order).toHaveBeenCalledWith('created_at', { ascending: false });
  expect(notes.order).toHaveBeenCalledWith('id');
  expect(result).toEqual({
    notes: [{ id: 'older-note' }],
    total: 45,
    decisions: 7,
    hasMore: true,
  });
});

it.each([
  ['42P01', undefined],
  ['PGRST205', undefined],
  ['42P01', false],
  ['PGRST205', false],
  ['42P01', true],
  ['PGRST205', true],
  ['XX000', undefined],
])(
  'throws when the session lookup fails with %s (required=%s)',
  async (code, required) => {
    const session = query({ data: null, error: { code, message: 'down' } });
    f.database.mockResolvedValue({ schema: () => ({ from: () => session }) });
    await expect(isParleySession('meeting', required)).rejects.toThrow(
      'Scenario access unavailable'
    );
  }
);

it('classifies a session lookup by session_mode and row presence', async () => {
  const dedicated = query({
    data: { session_mode: 'dedicated' },
    error: null,
  });
  f.database.mockResolvedValue({ schema: () => ({ from: () => dedicated }) });
  expect(await isParleySession('meeting')).toBe(true);
  const activity = query({
    data: { session_mode: 'activity' },
    error: null,
  });
  f.database.mockResolvedValue({ schema: () => ({ from: () => activity }) });
  expect(await isParleySession('meeting')).toBe(false);
  const missing = query({ data: null, error: null });
  f.database.mockResolvedValue({ schema: () => ({ from: () => missing }) });
  expect(await isParleySession('meeting')).toBe(false);
});
