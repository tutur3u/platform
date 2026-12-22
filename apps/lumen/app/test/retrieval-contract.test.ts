import { expect, test } from 'bun:test';
import { prepare } from '../src/retrieval/rank';
import { fixtures } from '../src/retrieval/fixtures';
import { methods } from '../src/retrieval/types';
import { evaluate } from '../src/retrieval/benchmark';

test('built-in suites repeat their ranks and every passage is the exact source slice', () => {
  for (const suite of fixtures) {
    const corpus = new Map(suite.documents.map(doc => [doc.id, doc.text]));
    const input = JSON.stringify(suite);
    const search = prepare(suite.documents);
    for (const method of methods) {
      const score = evaluate(suite, method, 3);
      for (const [i, item] of suite.cases.entries()) {
        const hits = search(item.question, method, 3);
        expect(hits).toEqual(score.cases[i]!.hits);
        expect(hits.length).toBeLessThanOrEqual(3);
        expect(new Set(hits.map(h => h.id)).size).toBe(hits.length);
        for (const hit of hits) {
          expect(Number.isFinite(hit.score)).toBe(true);
          expect(hit.start).toBeGreaterThanOrEqual(0);
          expect(hit.end).toBeLessThanOrEqual(corpus.get(hit.id)!.length);
          expect(hit.end).toBeGreaterThan(hit.start);
          expect(hit.excerpt).toBe(corpus.get(hit.id)!.slice(hit.start, hit.end));
        }
      }
    }
    expect(JSON.stringify(suite)).toBe(input);
  }
});

test('a late child with a repeated heading is retrievable through its parent', () => {
  const document = { id: 'ledger', title: 'Handbook', text:
    '# North office\n## Cutoff\nStandard check-in.\n' + 'Ordinary text. '.repeat(500)
    + '\n# Patagonia\n## Cutoff\nArrival requires a violet ticket.' };
  const [match] = prepare([document])('Patagonia cutoff', 'outline', 1);
  expect(match?.excerpt).toContain('violet ticket');
});

test('a single shared word cannot support an otherwise unrelated long question', () => {
  const search = prepare([{ id: 'a', title: 'June', text: 'Monthly update for the rail station.' }]);
  for (const method of ['lexical', 'outline', 'hybrid'] as const) {
    expect(search('Monthly accounting budget for desert solar installations', method, 3)).toEqual([]);
    expect(search('rail station', method, 3)[0]?.id).toBe('a');
  }
});

test('hybrid recovers both parts of a compound question without duplicates', () => {
  const search = prepare([
    { id: 'bus', title: 'Coach', text: 'Night shuttle arrivals at Elm station end by 22:00.' },
    { id: 'boat', title: 'Boat', text: 'Emergency deck illumination lasts ninety minutes.' },
    { id: 'noise', title: 'News', text: 'A cloudy night in the mountains.' },
  ]);
  const hits = search('Night shuttle arrivals at Elm station and emergency deck illumination duration', 'hybrid', 2);
  expect(hits.map(h => h.id).sort()).toEqual(['boat', 'bus']);
  expect(hits.find(h => h.id === 'boat')?.excerpt).toContain('ninety minutes');
});

test('sample suites guard retrieval quality separately from machine timing', () => {
  for (const suite of fixtures) {
    const score = evaluate(suite, 'hybrid', 3);
    expect(score.hitRate).toBe(1);
    expect(score.recall!).toBeGreaterThanOrEqual(0.875);
    expect(score.evidenceRate).toBe(1);
  }
});
