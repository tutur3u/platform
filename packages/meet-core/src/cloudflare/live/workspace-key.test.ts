import { expect, it, vi } from 'vitest';
import { readLiveWorkspaceKeyRef } from './workspace-key';

const broker = (resolution: unknown) =>
  ({
    resolveAiProvider: vi.fn(async () => ({ status: 'ok', resolution })),
  }) as unknown as Parameters<typeof readLiveWorkspaceKeyRef>[0];
const workspace = { status: 'active', keyRef: 'ws-key' };

it('returns an active workspace key only while the platform registry admits it', async () => {
  for (const state of ['active', 'unmanaged'])
    expect(
      await readLiveWorkspaceKeyRef(
        broker({ platform: { state, keyRef: 'p' }, workspace }),
        'ws'
      )
    ).toBe('ws-key');
  for (const platform of [{ state: 'unavailable' }, undefined])
    expect(
      await readLiveWorkspaceKeyRef(broker({ platform, workspace }), 'ws')
    ).toBeUndefined();
});

it('returns nothing for an inactive key, a refusal or a broker failure', async () => {
  expect(
    await readLiveWorkspaceKeyRef(
      broker({
        platform: { state: 'active', keyRef: 'p' },
        workspace: { status: 'invalid' },
      }),
      'ws'
    )
  ).toBeUndefined();
  expect(
    await readLiveWorkspaceKeyRef(
      {
        resolveAiProvider: vi.fn(async () => {
          throw new Error('down');
        }),
      } as unknown as Parameters<typeof readLiveWorkspaceKeyRef>[0],
      'ws'
    )
  ).toBeUndefined();
  expect(await readLiveWorkspaceKeyRef(undefined, 'ws')).toBeUndefined();
});
