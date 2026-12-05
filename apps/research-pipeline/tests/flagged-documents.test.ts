import { expect, test } from 'vitest';
import { pipelineStages } from '@tuturuuu/research-core';
import { setup } from './setup';

test.each([
  ['facts.txt', 'text/plain'],
  ['scan.pdf', 'application/pdf'],
])(
  'an unreadable %s is kept with its flag and never reaches an extraction model',
  async (name, mediaType) => {
    const t = await setup(name, mediaType);
    const flagged = { ...t.document, flag: 'unreadable' as const };
    await t.data.put('documents', flagged);
    for (const stage of pipelineStages) await t.execute(stage);
    expect(await t.state.getRun(t.run.id)).toMatchObject({
      stage: 'read',
      status: 'skipped',
      reason: 'unreadable',
    });
    expect(t.sourceRead).not.toHaveBeenCalled();
    expect(t.artifactWrite).not.toHaveBeenCalled();
    expect(t.model.calls).toHaveLength(0);
    expect(t.vectorUpsert).not.toHaveBeenCalled();
    expect(t.writeResult).not.toHaveBeenCalled();
    expect(await t.data.get('documents', 'project', t.document.id)).toEqual(
      flagged
    );
  }
);

test('an unknown-type flag skips a document whatever its kind', async () => {
  const t = await setup();
  await t.data.put('documents', { ...t.document, flag: 'unknown-type' });
  for (const stage of pipelineStages) await t.execute(stage);
  expect(await t.state.getRun(t.run.id)).toMatchObject({
    status: 'skipped',
    reason: 'unknown-type',
  });
  expect(t.model.calls).toHaveLength(0);
});
