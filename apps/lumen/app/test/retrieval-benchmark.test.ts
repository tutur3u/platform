import { describe, expect, test } from 'bun:test';
import {
  evaluate,
  parseSuite,
  SUITE_LIMITS,
  type PrepareFn,
} from '../src/retrieval/benchmark';
import { TEST_QUESTIONS, TEST_RESULTS } from '../src/retrieval/test-results';
import { fixtures } from '../src/retrieval/fixtures';
import {
  methods,
  type Document,
  type Hit,
  type Method,
  type Suite,
} from '../src/retrieval/types';

function makeHit(
  id: string,
  excerpt: string,
  score = 1,
  path: string[] = ['Section 1'],
): Hit {
  return {
    id,
    path,
    excerpt,
    start: 0,
    end: excerpt.length,
    score,
  };
}

function makeSuite(overrides: Partial<Suite> = {}): Suite {
  return {
    name: 'Minimal Suite',
    documents: [
      { id: 'neg', title: 'Distractor', text: 'unrelated distractor alpha' },
      {
        id: 'd1',
        title: 'Doc One',
        text: '# Policy\nExact quote alpha is here.',
      },
      {
        id: 'd2',
        title: 'Doc Two',
        text: '# Addendum\nSecondary clause beta is here.',
      },
    ],
    cases: [
      {
        question: 'Where is alpha?',
        expected: ['d1'],
        evidence: 'Exact quote alpha',
      },
      {
        question: 'Combine alpha and beta',
        expected: ['d1', 'd2'],
      },
      {
        question: 'Unanswered topic gamma?',
        expected: [],
      },
    ],
    ...overrides,
  };
}

describe('parseSuite', () => {
  test('parses a valid suite and returns a defensive copy', () => {
    const raw = makeSuite();
    const parsed = parseSuite(raw);

    expect(parsed).toEqual(raw);
    const firstDoc = raw.documents[0];
    const firstCase = raw.cases[0];
    if (firstDoc) firstDoc.title = 'Mutated';
    if (firstCase) firstCase.expected.push('d2');

    expect(parsed.documents[0]?.title).toBe('Distractor');
    expect(parsed.cases[0]?.expected).toEqual(['d1']);
  });

  test('accepts boundary sizes (100-char name, 100 docs, 100 cases, 50K doc, 500K total)', () => {
    const boundaryNameSuite = makeSuite({
      name: 'a'.repeat(SUITE_LIMITS.maxNameLength),
      documents: Array.from({ length: 10 }, (_, idx) => ({
        id: `doc-${idx}`,
        title: `Doc ${idx}`,
        text: 'x'.repeat(SUITE_LIMITS.maxDocumentChars),
      })),
      cases: [{ question: 'No match', expected: [] }],
    });
    expect(parseSuite(boundaryNameSuite).documents).toHaveLength(10);

    const maxCountSuite: Suite = {
      name: 'Max Counts',
      documents: Array.from({ length: SUITE_LIMITS.maxDocuments }, (_, idx) => ({
        id: `d-${idx}`,
        title: `Title ${idx}`,
        text: `Content ${idx}`,
      })),
      cases: Array.from({ length: SUITE_LIMITS.maxCases }, (_, idx) => ({
        question: `Question ${idx}?`,
        expected: [`d-${idx}`],
      })),
    };
    const parsedCounts = parseSuite(maxCountSuite);
    expect(parsedCounts.documents).toHaveLength(SUITE_LIMITS.maxDocuments);
    expect(parsedCounts.cases).toHaveLength(SUITE_LIMITS.maxCases);
  });

  test('rejects invalid shapes, extra keys, and bound violations', () => {
    const invalidInputs: unknown[] = [
      null,
      undefined,
      'suite',
      42,
      [],
      new Date(),
      { ...makeSuite(), extra: true },
      { ...makeSuite(), name: '' },
      { ...makeSuite(), name: '   ' },
      { ...makeSuite(), name: 'n'.repeat(SUITE_LIMITS.maxNameLength + 1) },
      { ...makeSuite(), documents: 'not-array' },
      { ...makeSuite(), documents: [] },
      {
        ...makeSuite(),
        documents: Array.from(
          { length: SUITE_LIMITS.maxDocuments + 1 },
          (_, i) => ({ id: `d-${i}`, title: 'T', text: 'Body' }),
        ),
        cases: [{ question: 'Q?', expected: [] }],
      },
      {
        name: 'Bad doc key',
        documents: [{ id: 'd1', title: 'T', text: 'Body', extra: 1 }],
        cases: [{ question: 'Q?', expected: [] }],
      },
      {
        name: 'Whitespace doc id',
        documents: [{ id: '   ', title: 'T', text: 'Body' }],
        cases: [{ question: 'Q?', expected: [] }],
      },
      {
        name: 'Duplicate doc ids',
        documents: [
          { id: 'd1', title: 'T1', text: 'Body 1' },
          { id: 'd1', title: 'T2', text: 'Body 2' },
        ],
        cases: [{ question: 'Q?', expected: [] }],
      },
      {
        name: 'Oversized doc text',
        documents: [
          {
            id: 'd1',
            title: 'Big',
            text: 'a'.repeat(SUITE_LIMITS.maxDocumentChars + 1),
          },
        ],
        cases: [{ question: 'Q?', expected: [] }],
      },
      {
        name: 'Oversized total text',
        documents: Array.from({ length: 11 }, (_, i) => ({
          id: `d-${i}`,
          title: `Doc ${i}`,
          text: 'b'.repeat(46_000),
        })),
        cases: [{ question: 'Q?', expected: [] }],
      },
      { ...makeSuite(), cases: [] },
      {
        ...makeSuite(),
        cases: Array.from({ length: SUITE_LIMITS.maxCases + 1 }, () => ({
          question: 'Q?',
          expected: [],
        })),
      },
      {
        ...makeSuite(),
        cases: [{ question: '   ', expected: [] }],
      },
      {
        ...makeSuite(),
        cases: [{ question: 'Q?', expected: ['d1'], extra: 'nope' }],
      },
    ];

    for (const bad of invalidInputs) {
      expect(() => parseSuite(bad)).toThrow();
    }
  });

  test('rejects unrunnable expectations (unknown, duplicate, abstention evidence, missing evidence text)', () => {
    const baseDocs: Document[] = [
      { id: 'd1', title: 'One', text: 'Alpha clause lives here.' },
      { id: 'd2', title: 'Two', text: 'Beta clause lives here.' },
    ];

    // Unknown expected document ID
    expect(() =>
      parseSuite({
        name: 'Unknown Expected',
        documents: baseDocs,
        cases: [{ question: 'Q?', expected: ['missing-id'] }],
      }),
    ).toThrow();

    // Duplicate IDs inside expected
    expect(() =>
      parseSuite({
        name: 'Duplicate Expected',
        documents: baseDocs,
        cases: [{ question: 'Q?', expected: ['d1', 'd1'] }],
      }),
    ).toThrow();

    // Evidence on abstention case
    expect(() =>
      parseSuite({
        name: 'Abstention With Evidence',
        documents: baseDocs,
        cases: [{ question: 'Q?', expected: [], evidence: 'Alpha clause' }],
      }),
    ).toThrow();

    // Empty/whitespace evidence
    expect(() =>
      parseSuite({
        name: 'Blank Evidence',
        documents: baseDocs,
        cases: [{ question: 'Q?', expected: ['d1'], evidence: '   ' }],
      }),
    ).toThrow();

    // Evidence present only in a non-expected document (not runnable)
    expect(() =>
      parseSuite({
        name: 'Evidence In Wrong Doc',
        documents: baseDocs,
        cases: [{ question: 'Q?', expected: ['d1'], evidence: 'Beta clause' }],
      }),
    ).toThrow();
  });
});

describe('evaluate', () => {
  test('computes perfect metrics across single, multi-relevant, evidence, and abstention cases', () => {
    const suite = makeSuite();
    const stubPrepare: PrepareFn = () => (question) => {
      if (question === 'Where is alpha?') {
        return [makeHit('d1', 'Exact quote alpha is here.', 0.9)];
      }
      if (question === 'Combine alpha and beta') {
        return [
          makeHit('d1', 'Exact quote alpha is here.', 0.9),
          makeHit('d2', 'Secondary clause beta is here.', 0.8),
        ];
      }
      return [];
    };

    const result = evaluate(suite, 'hybrid', 3, stubPrepare);

    expect(result.hitRate).toBe(1);
    expect(result.recall).toBe(1);
    expect(result.mrr).toBe(1);
    expect(result.evidenceRate).toBe(1);
    expect(result.abstentionRate).toBe(1);
    expect(result.buildMs).toBeGreaterThanOrEqual(0);
    expect(result.p50Ms).toBeGreaterThanOrEqual(0);
    expect(result.p95Ms).toBeGreaterThanOrEqual(result.p50Ms);
    expect(result.cases.map((c) => c.pass)).toEqual([true, true, true]);
  });

  test('penalizes intentionally wrong hits, wrong-doc evidence, missing multi-relevant, and false-positive abstention', () => {
    const suite: Suite = {
      name: 'Wrong Hits Suite',
      documents: [
        { id: 'neg', title: 'Neg', text: 'Decoy contains Exact quote alpha.' },
        { id: 'd1', title: 'D1', text: 'Exact quote alpha is inside D1.' },
        { id: 'd2', title: 'D2', text: 'Second required doc D2.' },
      ],
      cases: [
        // Case 0: Wrong doc at rank 1 contains the evidence string; D1 at rank 2 lacks evidence in its excerpt
        {
          question: 'q0',
          expected: ['d1'],
          evidence: 'Exact quote alpha',
        },
        // Case 1: Totally wrong hit (miss)
        {
          question: 'q1',
          expected: ['d2'],
        },
        // Case 2: Multi-relevant where ranker returns 2 hits from d1 and omits d2
        {
          question: 'q2',
          expected: ['d1', 'd2'],
        },
        // Case 3: Abstention case where ranker wrongly returns a hit
        {
          question: 'q3',
          expected: [],
        },
      ],
    };

    const wrongPrepare: PrepareFn = () => (question) => {
      if (question === 'q0') {
        return [
          makeHit('neg', 'Decoy contains Exact quote alpha.', 0.95),
          makeHit('d1', 'Truncated excerpt without target phrase.', 0.8),
        ];
      }
      if (question === 'q1') {
        return [makeHit('neg', 'Wrong document', 0.9)];
      }
      if (question === 'q2') {
        return [
          makeHit('d1', 'Chunk A from d1', 0.9, ['Sec 1']),
          makeHit('d1', 'Chunk B from d1', 0.7, ['Sec 2']),
        ];
      }
      return [makeHit('neg', 'False positive on abstention', 0.5)];
    };

    const result = evaluate(suite, 'lexical', 3, wrongPrepare);

    // Positive cases: q0 (hit=1, recall=1, rr=0.5, evidence=0), q1 (hit=0, recall=0, rr=0), q2 (hit=1, recall=0.5, rr=1)
    expect(result.hitRate).toBeCloseTo(2 / 3, 6);
    expect(result.recall).toBeCloseTo((1 + 0 + 0.5) / 3, 6);
    expect(result.mrr).toBeCloseTo((0.5 + 0 + 1) / 3, 6);
    expect(result.evidenceRate).toBe(0);
    // Abstention case q3 failed and did NOT dilute positive metrics
    expect(result.abstentionRate).toBe(0);
    expect(result.cases.map((c) => c.pass)).toEqual([false, false, false, false]);
  });

  test('returns null for metrics with zero denominators', () => {
    const abstentionOnly: Suite = {
      name: 'Abstention Only',
      documents: [{ id: 'd1', title: 'Doc', text: 'Some text' }],
      cases: [{ question: 'Anything?', expected: [] }],
    };

    const emptyStub: PrepareFn = () => () => [];
    const abstRes = evaluate(abstentionOnly, 'outline', 3, emptyStub);
    expect(abstRes.hitRate).toBeNull();
    expect(abstRes.recall).toBeNull();
    expect(abstRes.mrr).toBeNull();
    expect(abstRes.evidenceRate).toBeNull();
    expect(abstRes.abstentionRate).toBe(1);

    const noEvidenceSuite: Suite = {
      name: 'No Evidence Positive',
      documents: [{ id: 'd1', title: 'Doc', text: 'Some text' }],
      cases: [{ question: 'Find doc', expected: ['d1'] }],
    };

    const hitStub: PrepareFn = () => () => [makeHit('d1', 'Some text')];
    const noEvRes = evaluate(noEvidenceSuite, 'outline', 3, hitStub);
    expect(noEvRes.hitRate).toBe(1);
    expect(noEvRes.recall).toBe(1);
    expect(noEvRes.mrr).toBe(1);
    expect(noEvRes.evidenceRate).toBeNull();
    expect(noEvRes.abstentionRate).toBeNull();
  });

  test('truncates ranker output at k', () => {
    const suite: Suite = {
      name: 'Top-K Truncation',
      documents: [
        { id: 'n1', title: 'N1', text: 'n1' },
        { id: 'n2', title: 'N2', text: 'n2' },
        { id: 'd1', title: 'D1', text: 'target' },
      ],
      cases: [{ question: 'q', expected: ['d1'] }],
    };

    const overReturningPrepare: PrepareFn = () => () => [
      makeHit('n1', 'n1', 0.9),
      makeHit('n2', 'n2', 0.8),
      makeHit('d1', 'target', 0.7),
    ];

    const res = evaluate(suite, 'hybrid', 2, overReturningPrepare);
    expect(res.cases[0]?.hits).toHaveLength(2);
    expect(res.hitRate).toBe(0);
    expect(res.cases[0]?.pass).toBe(false);
  });

  test('rejects invalid method, invalid k, and invalid suite', () => {
    const suite = makeSuite();
    const stub: PrepareFn = () => () => [];

    expect(() =>
      evaluate(suite, 'vector' as Method, 3, stub),
    ).toThrow();
    expect(() => evaluate(suite, 'classic', 0, stub)).toThrow();
    expect(() => evaluate(suite, 'classic', -2, stub)).toThrow();
    expect(() => evaluate(suite, 'classic', 1.5, stub)).toThrow();
    expect(() => evaluate(suite, 'classic', Number.NaN, stub)).toThrow();
    expect(() =>
      evaluate({ ...suite, name: '' }, 'classic', 3, stub),
    ).toThrow();
  });
});

describe('fixtures', () => {
  test('provides at least 3 valid, original, multilingual suites with hard negatives, multi-relevant, evidence, and abstention', () => {
    expect(fixtures.length).toBeGreaterThanOrEqual(3);

    let hasVietnamese = false;
    let hasEnglish = false;

    for (const suite of fixtures) {
      const parsed = parseSuite(suite);
      expect(parsed.cases.some((c) => c.expected.length === 0)).toBe(true);
      expect(parsed.cases.some((c) => c.expected.length >= 2)).toBe(true);
      expect(parsed.cases.some((c) => c.evidence !== undefined)).toBe(true);

      // First document is a hard negative / distractor rather than an expected doc,
      // ensuring input-order classic baseline cannot trivially ace top-1.
      const firstDocId = parsed.documents[0]?.id;
      const expectedIds = new Set(parsed.cases.flatMap((c) => c.expected));
      expect(firstDocId).toBeDefined();
      if (firstDocId !== undefined) {
        expect(expectedIds.has(firstDocId)).toBe(false);
      }

      const corpusText = parsed.documents.map((d) => d.text).join('\n');
      if (/[ăâđêôơư]/i.test(corpusText)) hasVietnamese = true;
      if (/\b(the|and|within|before)\b/i.test(corpusText)) hasEnglish = true;
    }

    expect(hasVietnamese).toBe(true);
    expect(hasEnglish).toBe(true);
  });

  test('evaluates every fixture suite across all methods with default ranker', () => {
    for (const suite of fixtures) {
      for (const method of methods) {
        const result = evaluate(suite, method, 3);
        expect(result.cases).toHaveLength(suite.cases.length);
        expect(result.buildMs).toBeGreaterThanOrEqual(0);
        expect(result.p50Ms).toBeGreaterThanOrEqual(0);
        expect(result.p95Ms).toBeGreaterThanOrEqual(result.p50Ms);

        for (const metric of [
          result.hitRate,
          result.recall,
          result.mrr,
          result.evidenceRate,
          result.abstentionRate,
        ]) {
          if (metric !== null) {
            expect(metric).toBeGreaterThanOrEqual(0);
            expect(metric).toBeLessThanOrEqual(1);
          }
        }

        for (const caseResult of result.cases) {
          expect(caseResult.hits.length).toBeLessThanOrEqual(3);
          expect(caseResult.ms).toBeGreaterThanOrEqual(0);
        }
      }
    }
  });
});

test('the results shown in Settings are those of the built-in sets', () => {
  for (const method of ['lexical', 'outline', 'hybrid'] as const) {
    const cases = fixtures.flatMap((suite) => evaluate(suite, method, 3).cases);
    expect(cases).toHaveLength(TEST_QUESTIONS);
    expect(cases.filter((item) => item.pass)).toHaveLength(TEST_RESULTS[method]!);
  }
});
