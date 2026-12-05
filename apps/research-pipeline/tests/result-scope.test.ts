import { expect, test } from 'vitest';
import { setup } from './setup';

type Graph = {
  graph: {
    facts: {
      projectId: string;
      documentId: string;
      spans: { fileId: string }[];
    }[];
    entities: { projectId: string }[];
    edges: { projectId: string; spans: { fileId: string }[] }[];
  };
  candidateCount: number;
};

const tamper: [string, (value: Graph) => void][] = [
  ['an entity', (value) => void (value.graph.entities[0]!.projectId = 'other')],
  ['a fact', (value) => void (value.graph.facts[0]!.projectId = 'other')],
  ['an edge', (value) => void (value.graph.edges[0]!.projectId = 'other')],
  [
    'a fact document',
    (value) => void (value.graph.facts[0]!.documentId = 'other'),
  ],
  [
    'a fact span file',
    (value) => void (value.graph.facts[0]!.spans[0]!.fileId = 'other'),
  ],
  [
    'an edge span file',
    (value) => void (value.graph.edges[0]!.spans[0]!.fileId = 'other'),
  ],
];

test.each(tamper)(
  'a linked result naming another project or file in %s is refused before any embed or write',
  async (_label, change) => {
    const t = await setup();
    for (const stage of ['read', 'extract', 'link'] as const)
      await t.execute(stage);
    const run = (await t.state.getRun(t.run.id))!;
    const get = t.artifacts.get.bind(t.artifacts);
    t.artifacts.get = async (projectId, key, maxBytes) => {
      const bytes = await get(projectId, key, maxBytes);
      if (!bytes || key !== run.artifact) return bytes;
      const value = JSON.parse(new TextDecoder().decode(bytes)) as Graph;
      change(value);
      return new TextEncoder().encode(JSON.stringify(value));
    };
    await t.execute('score');
    expect(await t.state.getRun(t.run.id)).toMatchObject({
      stage: 'score',
      status: 'failed',
      reason: 'invalid-input',
    });
    expect(t.model.calls.map(({ purpose }) => purpose)).toEqual(['extract']);
    expect(t.vectorUpsert).not.toHaveBeenCalled();
    expect(t.writeResult).not.toHaveBeenCalled();
  }
);
