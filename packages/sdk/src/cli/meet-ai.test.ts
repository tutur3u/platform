import { describe, expect, it, vi } from 'vitest';
import { MIRA_WORKSPACE_TERMS_VERSION } from '@tuturuuu/internal-api/workspace-configs';
import {
  executeMeetAiCommand,
  MEET_AI_TERMS_VERSION,
  parseMeetAiCommand,
} from './meet-ai';

const WS = '0f1a64f7-780f-4d30-9d72-5530f204e95c';
const MEETING = '7f2a528e-3bff-40ee-bfda-5b944ad03ed8';
const off = {
  attested: false,
  attestedAt: null,
  canEdit: true,
  editRole: 'admin',
};
const on = {
  attested: true,
  attestedAt: '2026-12-01T06:00:00Z',
  attestedByRole: 'admin',
  canEdit: true,
  editRole: 'admin',
};

function api(responses: Record<string, unknown[]>) {
  return vi.fn(
    async (path: string, init?: { method?: string; body?: string }) => {
      const key = `${init?.method ?? 'GET'} ${path}`;
      const queue = responses[key];
      if (!queue?.length)
        return { ok: false, status: 404, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => queue.shift() };
    }
  );
}

describe('ttr meet ai parsing', () => {
  it('accepts workspace and room targets', () => {
    expect(parseMeetAiCommand(['ai', 'status', WS]).target).toEqual({
      kind: 'workspace',
      id: WS,
    });
    expect(parseMeetAiCommand(['ai', 'fix', `room:${MEETING}`]).target).toEqual(
      { kind: 'room', id: MEETING }
    );
  });

  it('refuses to apply without the explicit 18+ confirmation, and bad targets', () => {
    expect(() => parseMeetAiCommand(['ai', 'fix', WS, '--apply'])).toThrow(
      /confirm-adults-only/
    );
    expect(() => parseMeetAiCommand(['ai', 'status', WS, '--apply'])).toThrow();
    expect(() => parseMeetAiCommand(['ai', 'fix', 'not-a-uuid'])).toThrow(
      /UUID/
    );
    expect(() => parseMeetAiCommand(['ai', 'fix', '--apply', WS])).toThrow();
  });
});

describe('ttr meet ai execution', () => {
  const setting = `/api/v1/workspaces/${WS}/settings/mira-audience`;

  it('reports status for a room through its workspace', async () => {
    const fetchApi = api({
      [`GET /api/v1/meetings/${MEETING}/mira-workspace`]: [
        { meetingId: MEETING, workspaceId: WS },
      ],
      [`GET ${setting}`]: [off],
    });
    const report = await executeMeetAiCommand(
      parseMeetAiCommand(['ai', 'status', `room:${MEETING}`]),
      fetchApi
    );
    expect(report).toMatchObject({
      workspaceId: WS,
      blocked: true,
      youMayFix: true,
      yourRole: 'admin',
    });
  });

  it('is a dry run until --apply, then records it in the caller’s name', async () => {
    const dry = api({ [`GET ${setting}`]: [off] });
    expect(
      await executeMeetAiCommand(parseMeetAiCommand(['ai', 'fix', WS]), dry)
    ).toMatchObject({ fix: 'dry_run' });
    expect(dry).toHaveBeenCalledTimes(1);

    const live = api({ [`GET ${setting}`]: [off], [`PUT ${setting}`]: [on] });
    const report = await executeMeetAiCommand(
      parseMeetAiCommand(['ai', 'fix', WS, '--apply', '--confirm-adults-only']),
      live
    );
    expect(report).toMatchObject({
      fix: 'applied',
      blocked: false,
      attestedByRole: 'admin',
    });
    const put = live.mock.calls.find(([, init]) => init?.method === 'PUT')!;
    expect(JSON.parse(put[1]!.body!)).toEqual({
      attested: true,
      termsVersion: '2026-11-29',
      confirmedByCaller: true,
    });
  });

  it('refuses a fix for someone who cannot make it', async () => {
    const fetchApi = api({
      [`GET ${setting}`]: [{ ...off, canEdit: false, editRole: null }],
    });
    await expect(
      executeMeetAiCommand(
        parseMeetAiCommand([
          'ai',
          'fix',
          WS,
          '--apply',
          '--confirm-adults-only',
        ]),
        fetchApi
      )
    ).rejects.toThrow(/owner, a workspace admin or Tuturuuu staff/);
  });
});

it('records the same terms version Meet requires', () => {
  expect(MEET_AI_TERMS_VERSION).toBe(MIRA_WORKSPACE_TERMS_VERSION);
});
