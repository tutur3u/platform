import { describe, expect, it, vi } from 'vitest';
import { createOfficeRevisionSaver } from './revision-save';

describe('Office revision saves', () => {
  it('uses the last acknowledged revision for each subsequent write', async () => {
    const write = vi
      .fn()
      .mockResolvedValueOnce({ revision: 5 })
      .mockResolvedValueOnce({ revision: 6 });
    const save = createOfficeRevisionSaver({
      revision: 4,
      schemaVersion: 1,
      transport: { write },
    });

    await save({ markdown: '# First' });
    await save({ markdown: '# Updated' });

    expect(write.mock.calls.map(([input]) => input)).toEqual([
      {
        content: { markdown: '# First' },
        content_schema_version: 1,
        base_revision: 4,
        checkpoint: true,
      },
      {
        content: { markdown: '# Updated' },
        content_schema_version: 1,
        base_revision: 5,
        checkpoint: true,
      },
    ]);
  });

  it('surfaces a conflict without advancing or retrying the write', async () => {
    const conflict = new Error('Revision conflict');
    const write = vi
      .fn()
      .mockRejectedValueOnce(conflict)
      .mockResolvedValueOnce({ revision: 8 });
    const save = createOfficeRevisionSaver({
      revision: 5,
      schemaVersion: 1,
      transport: { write },
    });

    await expect(save('unsaved draft')).rejects.toBe(conflict);
    expect(write).toHaveBeenCalledTimes(1);
    await save('another draft');
    expect(write.mock.calls[1]?.[0]).toMatchObject({ base_revision: 5 });
  });

  it('rejects overlapping saves and passes through cancellation', async () => {
    let complete: (result: { revision: number }) => void = () => undefined;
    const write = vi.fn(
      () =>
        new Promise<{ revision: number }>((resolve) => {
          complete = resolve;
        })
    );
    const save = createOfficeRevisionSaver({
      revision: 1,
      schemaVersion: 1,
      transport: { write },
    });
    const signal = new AbortController().signal;
    const pending = save('first', signal);

    await expect(save('second')).rejects.toMatchObject({
      message: 'An Office save is already in flight',
    });
    expect(write).toHaveBeenCalledWith(
      {
        content: 'first',
        content_schema_version: 1,
        base_revision: 1,
        checkpoint: true,
      },
      signal
    );

    complete({ revision: 2 });
    await pending;
    const reason = new Error('Cancelled');
    await expect(save('aborted', AbortSignal.abort(reason))).rejects.toBe(
      reason
    );
    expect(write).toHaveBeenCalledTimes(1);
  });
});
