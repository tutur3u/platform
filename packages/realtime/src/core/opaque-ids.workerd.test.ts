import { join } from 'node:path';
import { build } from 'esbuild';
import { Miniflare } from 'miniflare';
import { describe, expect, it } from 'vitest';
import {
  openChannelOwner,
  openPreviewOwner,
  sealChannelOwner,
  sealPreviewOwner,
} from './opaque-ids';

// workerd's node:crypto is stricter than Node's, so the seals that Workers
// mint are exercised in workerd with the Meet Worker's compatibility settings.
const SECRET = 'opaque-id-fixture-secret';
const OWNER = '10000000-0000-4000-8000-000000000001';
const TOPIC = 'meeting-document-20000000-0000-4000-8000-000000000001';
const SCOPE = { projectId: 'project', port: 3000, roomId: 'room' };

async function runInWorkerd(input: unknown) {
  const {
    outputFiles: [bundle],
  } = await build({
    entryPoints: [join(__dirname, '../../fixtures/opaque-ids-worker.ts')],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
  });
  const mf = new Miniflare({
    host: '127.0.0.1',
    port: 0,
    workers: [
      {
        config: {
          name: 'opaque-ids-fixture',
          compatibilityDate: '2026-09-06',
          compatibilityFlags: [
            'nodejs_compat',
            'global_fetch_strictly_public',
            'enable_request_signal',
          ],
          manifest: {
            mainModule: 'worker.mjs',
            modules: {
              'worker.mjs': { type: 'esm', contents: bundle!.text },
            },
          },
        },
      },
    ],
  });
  try {
    const response = await mf.dispatchFetch('http://fixture.invalid/', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return (await response.json()) as Record<string, { value?: string }>;
  } finally {
    await mf.dispose();
  }
}

describe('owner seals in workerd', () => {
  it('seal and open channel and preview owners, matching Node', async () => {
    const result = await runInWorkerd({
      secret: SECRET,
      owner: OWNER,
      topic: TOPIC,
      scope: SCOPE,
      channelSeal: sealChannelOwner(SECRET, TOPIC, OWNER),
      previewSeal: sealPreviewOwner(SECRET, SCOPE, OWNER),
    });

    expect(result).toEqual({
      channel: { value: expect.any(String) },
      preview: { value: expect.any(String) },
      openedChannel: { value: OWNER },
      openedPreview: { value: OWNER },
      openedNodeChannel: { value: OWNER },
      openedNodePreview: { value: OWNER },
    });
    expect(openChannelOwner(SECRET, TOPIC, result.channel!.value!)).toBe(OWNER);
    expect(openPreviewOwner(SECRET, SCOPE, result.preview!.value!)).toBe(OWNER);
  }, 90_000);
});
