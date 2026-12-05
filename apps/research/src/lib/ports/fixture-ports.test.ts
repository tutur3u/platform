import { describe, expect, it } from 'vitest';
import {
  createFixturePorts,
  FIXTURE_MAX_FILES,
  FIXTURE_PROJECT_ID,
} from './fixture-ports';
import { fixtureFacts, fixtureIdeas } from './fixture-review';

const scope = { projectId: FIXTURE_PROJECT_ID };

describe('fixture review ports', () => {
  it('quotes every span exactly from its page', () => {
    for (const item of [...fixtureFacts(), ...fixtureIdeas()])
      for (const span of item.excerpt.spans) {
        expect(span.fileId).toBe(item.excerpt.documentId);
        expect(span.page).toBe(item.excerpt.page);
        expect(span.start).toBeGreaterThanOrEqual(0);
        expect(span.end).toBeLessThanOrEqual(item.excerpt.text.length);
        expect(
          item.excerpt.text.slice(span.start, span.end).isWellFormed()
        ).toBe(true);
      }
  });

  it('counts UTF-16 units after an astral character in the fixture', () => {
    const fact = fixtureFacts().find(
      (item) => item.target.id === 'fact-contract-c118'
    );
    const span = fact?.excerpt.spans[0];
    expect(span && fact?.excerpt.text.slice(span.start, span.end)).toBe(
      'ký hợp đồng C-118 ngày 20/05/2022'
    );
    expect(span?.start).toBe(
      Array.from(fact?.excerpt.text ?? '')
        .join('')
        .indexOf('ký hợp đồng')
    );
  });

  it('removes answered items and counts them as progress', async () => {
    const ports = createFixturePorts();
    const before = await ports.reviewQueue.load({ ...scope, lane: 'facts' });
    const first = before.items[0];
    expect(first).toBeDefined();
    await ports.reviewAnswers.submit({
      ...scope,
      target: first!.target,
      decision: { status: 'correct' },
    });
    const after = await ports.reviewQueue.load({ ...scope, lane: 'facts' });
    expect(after.answered).toBe(1);
    expect(after.total).toBe(before.total);
    expect(after.items.map((item) => item.target.id)).not.toContain(
      first!.target.id
    );
    expect(await ports.reviewQueue.counts(scope)).toEqual({
      facts: before.total - 1,
      ideas: fixtureIdeas().length,
    });
  });

  it('refuses an empty correction', async () => {
    const ports = createFixturePorts();
    await expect(
      ports.reviewAnswers.submit({
        ...scope,
        target: { kind: 'fact', id: 'fact-case-filed' },
        decision: { status: 'corrected', correctedValue: '  ' },
      })
    ).rejects.toThrow();
  });

  it('answers like a missing project for any other project id', async () => {
    const ports = createFixturePorts();
    const other = { projectId: 'someone-elses' };
    await expect(
      ports.reviewQueue.load({ ...other, lane: 'facts' })
    ).rejects.toThrow('not found');
    await expect(
      ports.reviewAnswers.submit({
        ...other,
        target: { kind: 'fact', id: 'fact-case-filed' },
        decision: { status: 'correct' },
      })
    ).rejects.toThrow('not found');
    await expect(ports.policy.boundary(other)).rejects.toThrow('not found');
    await expect(
      ports.explore.suggestions({ ...other, locale: 'en' })
    ).rejects.toThrow();
  });
});

describe('fixture explore port', () => {
  it('shows a confirmed link as checked everywhere', async () => {
    const ports = createFixturePorts();
    const ask = () =>
      ports.explore.ask({
        ...scope,
        question: 'How is Case 2291 connected to Bayline Ltd?',
        locale: 'en',
      });
    const before = await ask();
    expect(before?.hops.map((hop) => hop.status)).toEqual([
      'checked',
      'likely',
    ]);
    await ports.reviewAnswers.submit({
      ...scope,
      target: { kind: 'edge', id: 'edge-shared-director' },
      decision: { status: 'correct' },
    });
    const after = await ask();
    expect(after?.hops.map((hop) => hop.status)).toEqual([
      'checked',
      'checked',
    ]);
    expect(after?.links.filter((link) => link.status !== 'context')).toEqual([
      { from: 'case-2291', to: 'harbor', status: 'checked' },
      { from: 'harbor', to: 'bayline', status: 'checked' },
    ]);
    const ideas = await ports.reviewQueue.load({ ...scope, lane: 'ideas' });
    expect(ideas.items.map((item) => item.target.id)).not.toContain(
      'edge-shared-director'
    );
  });

  it('answers in the reader language and says when it has no answer', async () => {
    const ports = createFixturePorts();
    const suggestions = await ports.explore.suggestions({
      ...scope,
      locale: 'vi',
    });
    expect(suggestions.map((s) => s.question)).toContain('Còn thiếu gì?');
    const vi = await ports.explore.ask({
      ...scope,
      question: 'Còn thiếu gì?',
      locale: 'vi',
    });
    expect(vi?.summary).toBe('Hợp đồng C-118 không có trang chữ ký.');
    expect(
      await ports.explore.ask({
        ...scope,
        question: 'weather tomorrow',
        locale: 'en',
      })
    ).toBeNull();
  });

  it('saves an answer and refuses unknown ones', async () => {
    const ports = createFixturePorts();
    await ports.explore.save({ ...scope, answerId: 'answer-missing' });
    const saved = await ports.explore.ask({
      ...scope,
      question: 'missing',
      locale: 'en',
    });
    expect(saved?.saved).toBe(true);
    await expect(
      ports.explore.save({ ...scope, answerId: 'nope' })
    ).rejects.toThrow();
  });
});

describe('fixture ingest port', () => {
  it('keeps and flags unknown types and reports live progress', async () => {
    let now = 1_000;
    const ports = createFixturePorts({ now: () => now });
    const { batchId } = await ports.ingest.start({
      ...scope,
      files: [
        { name: 'case_file.pdf', size: 4_000_000, type: 'application/pdf' },
        { name: 'legacy.dat', size: 10, type: '' },
      ],
    });
    const at = async (ms: number) => {
      now = 1_000 + ms;
      return ports.ingest.status({ ...scope, batchId });
    };
    const start = await at(0);
    expect(
      start.files.map((file) => [file.kind, file.flagged, file.state])
    ).toEqual([
      ['pdf', false, 'queued'],
      ['unknown', true, 'queued'],
    ]);
    const middle = await at(400);
    expect(middle.files[0]).toMatchObject({ state: 'uploading', percent: 50 });
    const end = await at(10_000);
    expect(end).toMatchObject({ done: 2, total: 2, complete: true });
    expect(end.files.every((file) => file.state === 'added')).toBe(true);
  });

  it('bounds batch size', async () => {
    const ports = createFixturePorts();
    const file = { name: 'a.txt', size: 1, type: 'text/plain' };
    await expect(ports.ingest.start({ ...scope, files: [] })).rejects.toThrow(
      RangeError
    );
    await expect(
      ports.ingest.start({
        ...scope,
        files: Array(FIXTURE_MAX_FILES + 1).fill(file),
      })
    ).rejects.toThrow(RangeError);
  });

  it('generates a sample pack with one flagged unknown export', async () => {
    const ports = createFixturePorts({ now: () => 0 });
    const { batchId } = await ports.ingest.generateSample({
      ...scope,
      scenario: 'compliance-finance',
      size: 'small',
    });
    const status = await ports.ingest.status({ ...scope, batchId });
    expect(status.source).toBe('sample');
    expect(
      status.files.filter((file) => file.flagged).map((file) => file.name)
    ).toEqual(['legacy_core_export.dat']);
  });
});

describe('fixture policy port', () => {
  it('names the real host of every allowed model, grouped by host', async () => {
    const view = await createFixturePorts().policy.boundary(scope);
    expect(view.dataBoundary).toBe('cloudflare-test');
    expect(view.hosts.map(({ host }) => host.displayName)).toEqual([
      'DeepInfra',
    ]);
    expect(view.hosts[0]?.models.length).toBe(3);
  });
});
