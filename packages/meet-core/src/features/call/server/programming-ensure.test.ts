import { access, mocks } from './programming.test.fixtures';
import { describe, expect, it } from 'vitest';
import { ensureMeetingProgramming } from './programming';

describe('ensureMeetingProgramming', () => {
  const savedId = '00000000-0000-4000-8000-000000000099';

  it('rejects non-hosts before reading room or series state', async () => {
    await expect(
      ensureMeetingProgramming({ ...access, isHost: false })
    ).rejects.toMatchObject({ status: 403 });
    expect(mocks.room).not.toHaveBeenCalled();
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('reuses the active room selection when one is already open', async () => {
    const active = {
      kind: 'playground' as const,
      id: savedId,
      language: 'python' as const,
    };
    mocks.room.mockResolvedValue({ selection: active });
    await expect(ensureMeetingProgramming(access)).resolves.toEqual({
      selection: active,
      reused: true,
    });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('reuses the persisted series playground before creating a fresh one', async () => {
    mocks.elevated.mockImplementation(async (name: string) => {
      if (name === 'list_meet_activity_instances') {
        return [
          {
            id: 'inst-1',
            ws_id: 'ws',
            series_key: 'project:p1',
            activity_kind: 'programming',
            title: 'Series Python',
            external_resource_id: savedId,
            metadata: { kind: 'playground', language: 'python' },
            is_active: true,
            created_by: 'actor',
            created_at: 't',
            updated_at: 't',
            last_opened_at: 't',
          },
        ];
      }
      if (name === 'meeting_programming_elevated') return true;
      return null;
    });
    mocks.getPlayground.mockResolvedValue({
      id: savedId,
      name: 'Series Python',
      language: 'python',
    });
    await expect(ensureMeetingProgramming(access)).resolves.toEqual({
      selection: { kind: 'playground', id: savedId, language: 'python' },
      reused: true,
    });
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.room).toHaveBeenCalledWith(
      access,
      expect.objectContaining({
        action: 'programming.set',
        selection: { kind: 'playground', id: savedId, language: 'python' },
      })
    );
  });

  it('auto-creates a default Python playground when none exists for the meeting or series', async () => {
    const createdId = '00000000-0000-4000-8000-0000000000aa';
    mocks.elevated.mockImplementation(async (name: string) => {
      if (name === 'list_meet_activity_instances') return [];
      if (name === 'meeting_programming_elevated') return true;
      return null;
    });
    mocks.create.mockResolvedValue({ id: createdId });
    mocks.getPlayground.mockResolvedValue({
      id: createdId,
      name: 'Python playground',
      language: 'python',
    });
    await expect(ensureMeetingProgramming(access)).resolves.toEqual({
      selection: { kind: 'playground', id: createdId, language: 'python' },
      reused: false,
    });
    expect(mocks.create).toHaveBeenCalledWith(
      'actor',
      { name: 'Python playground', language: 'python' },
      'meeting',
      { empty: false }
    );
  });
});
