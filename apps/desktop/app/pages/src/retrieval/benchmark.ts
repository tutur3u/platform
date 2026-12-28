import { prepare } from './rank';
import {
  methods,
  type Case,
  type Document,
  type Hit,
  type Method,
  type Suite,
} from './types';

export const SUITE_LIMITS = {
  maxNameLength: 100,
  maxDocuments: 100,
  maxDocumentChars: 50_000,
  maxTotalChars: 500_000,
  maxCases: 100,
} as const;

export type SearchFn = (
  question: string,
  method: Method,
  limit: number,
  vectorIds?: string[],
) => Hit[];

export type PrepareFn = (documents: Document[]) => SearchFn;

export type CaseEvaluation = {
  hits: Hit[];
  pass: boolean;
  ms: number;
};

export type EvaluationResult = {
  hitRate: number | null;
  recall: number | null;
  mrr: number | null;
  evidenceRate: number | null;
  abstentionRate: number | null;
  buildMs: number;
  p50Ms: number;
  p95Ms: number;
  cases: CaseEvaluation[];
};

const SUITE_KEYS = ['name', 'documents', 'cases'] as const;
const DOCUMENT_KEYS = ['id', 'title', 'text'] as const;
const CASE_KEYS = ['question', 'expected', 'evidence'] as const;
const METHOD_SET = new Set<string>(methods);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function assertAllowedKeys(
  obj: Record<string, unknown>,
  allowed: readonly string[],
  context: string,
): void {
  const allowedSet = new Set(allowed);
  for (const key of Object.keys(obj)) {
    if (!allowedSet.has(key)) {
      throw new Error(`${context} contains unexpected property "${key}"`);
    }
  }
}

function assertNonEmptyString(value: unknown, context: string): string {
  if (typeof value !== 'string') {
    throw new Error(`${context} must be a string`);
  }
  if (value.trim().length === 0) {
    throw new Error(`${context} must be a non-empty string`);
  }
  return value;
}

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1),
  );
  return sorted[index] ?? 0;
}

/** Validates an untrusted benchmark suite definition into a clean Suite. */
export function parseSuite(input: unknown): Suite {
  if (!isPlainObject(input)) {
    throw new Error('Suite must be a plain object');
  }
  assertAllowedKeys(input, SUITE_KEYS, 'Suite');

  const name = assertNonEmptyString(input.name, 'Suite.name');
  if (name.length > SUITE_LIMITS.maxNameLength) {
    throw new Error(
      `Suite.name exceeds maximum length of ${SUITE_LIMITS.maxNameLength} characters`,
    );
  }

  if (!Array.isArray(input.documents)) {
    throw new Error('Suite.documents must be an array');
  }
  if (input.documents.length === 0) {
    throw new Error('Suite.documents must contain at least 1 document');
  }
  if (input.documents.length > SUITE_LIMITS.maxDocuments) {
    throw new Error(
      `Suite.documents exceeds maximum of ${SUITE_LIMITS.maxDocuments} documents`,
    );
  }

  const documents: Document[] = [];
  const docById = new Map<string, Document>();
  let totalChars = 0;

  for (let i = 0; i < input.documents.length; i++) {
    const rawDoc = input.documents[i];
    const ctx = `Suite.documents[${i}]`;
    if (!isPlainObject(rawDoc)) {
      throw new Error(`${ctx} must be a plain object`);
    }
    assertAllowedKeys(rawDoc, DOCUMENT_KEYS, ctx);

    const id = assertNonEmptyString(rawDoc.id, `${ctx}.id`);
    if (id.length > 128) throw new Error('Document ID too long');
    if (docById.has(id)) {
      throw new Error(`${ctx}.id "${id}" is duplicated`);
    }

    const title = assertNonEmptyString(rawDoc.title, `${ctx}.title`);
    if (title.length > 300) throw new Error('Document title too long');
    const text = assertNonEmptyString(rawDoc.text, `${ctx}.text`);

    if (text.length > SUITE_LIMITS.maxDocumentChars) {
      throw new Error(
        `${ctx}.text exceeds maximum of ${SUITE_LIMITS.maxDocumentChars} characters`,
      );
    }

    totalChars += text.length;
    if (totalChars > SUITE_LIMITS.maxTotalChars) {
      throw new Error(
        `Suite total document text exceeds maximum of ${SUITE_LIMITS.maxTotalChars} characters`,
      );
    }

    const doc: Document = { id, title, text };
    documents.push(doc);
    docById.set(id, doc);
  }

  if (!Array.isArray(input.cases)) {
    throw new Error('Suite.cases must be an array');
  }
  if (input.cases.length === 0) {
    throw new Error('Suite.cases must contain at least 1 case');
  }
  if (input.cases.length > SUITE_LIMITS.maxCases) {
    throw new Error(
      `Suite.cases exceeds maximum of ${SUITE_LIMITS.maxCases} cases`,
    );
  }

  const cases: Case[] = [];

  for (let i = 0; i < input.cases.length; i++) {
    const rawCase = input.cases[i];
    const ctx = `Suite.cases[${i}]`;
    if (!isPlainObject(rawCase)) {
      throw new Error(`${ctx} must be a plain object`);
    }
    assertAllowedKeys(rawCase, CASE_KEYS, ctx);

    const question = assertNonEmptyString(rawCase.question, `${ctx}.question`);
    if (question.length > 2000) throw new Error('Question too long');

    if (!Array.isArray(rawCase.expected)) {
      throw new Error(`${ctx}.expected must be an array`);
    }

    const expected: string[] = [];
    const seenExpected = new Set<string>();
    const expectedDocs: Document[] = [];

    for (let j = 0; j < rawCase.expected.length; j++) {
      const expectedId = assertNonEmptyString(
        rawCase.expected[j],
        `${ctx}.expected[${j}]`,
      );
      if (seenExpected.has(expectedId)) {
        throw new Error(`${ctx}.expected contains duplicate id "${expectedId}"`);
      }
      const targetDoc = docById.get(expectedId);
      if (!targetDoc) {
        throw new Error(
          `${ctx}.expected references unknown document "${expectedId}"`,
        );
      }
      seenExpected.add(expectedId);
      expected.push(expectedId);
      expectedDocs.push(targetDoc);
    }

    let evidence: string | undefined;
    if (rawCase.evidence !== undefined) {
      const parsedEvidence = assertNonEmptyString(
        rawCase.evidence,
        `${ctx}.evidence`,
      );
      if (expected.length === 0) {
        throw new Error(
          `${ctx}.evidence cannot be set on an abstention case (empty expected)`,
        );
      }
      if (!expectedDocs.some((doc) => doc.text.includes(parsedEvidence))) {
        throw new Error(
          `${ctx}.evidence does not appear in any expected document text`,
        );
      }
      evidence = parsedEvidence;
    }

    cases.push(
      evidence === undefined
        ? { question, expected }
        : { question, expected, evidence },
    );
  }

  return { name, documents, cases };
}

/** Runs a validated suite through a retrieval method and computes metrics. */
export function evaluate(
  suite: Suite,
  method: Method,
  k: number,
  prepareFn: PrepareFn = prepare,
): EvaluationResult {
  if (!METHOD_SET.has(method)) {
    throw new Error(`Invalid retrieval method "${String(method)}"`);
  }
  if (!Number.isInteger(k) || k < 1) {
    throw new Error('k must be a positive integer');
  }

  const validated = parseSuite(suite);

  const buildStart = nowMs();
  const search = prepareFn(validated.documents);
  const buildMs = Math.max(0, nowMs() - buildStart);

  let positiveTotal = 0;
  let hitCount = 0;
  let recallSum = 0;
  let mrrSum = 0;
  let evidenceTotal = 0;
  let evidenceHits = 0;
  let abstentionTotal = 0;
  let abstentionHits = 0;

  const durations: number[] = [];
  const caseResults: CaseEvaluation[] = [];

  for (const testCase of validated.cases) {
    const caseStart = nowMs();
    const rawHits = search(testCase.question, method, k);
    const ms = Math.max(0, nowMs() - caseStart);

    const hits = rawHits.slice(0, k);
    durations.push(ms);

    if (testCase.expected.length === 0) {
      abstentionTotal += 1;
      const pass = hits.length === 0;
      if (pass) {
        abstentionHits += 1;
      }
      caseResults.push({ hits, pass, ms });
      continue;
    }

    positiveTotal += 1;
    const expectedSet = new Set(testCase.expected);
    const matchedIds = new Set<string>();
    let firstRelevantIndex = -1;

    for (let i = 0; i < hits.length; i++) {
      const hit = hits[i];
      if (!hit || !expectedSet.has(hit.id)) {
        continue;
      }
      if (firstRelevantIndex === -1) {
        firstRelevantIndex = i;
      }
      matchedIds.add(hit.id);
    }

    if (firstRelevantIndex !== -1) {
      hitCount += 1;
      mrrSum += 1 / (firstRelevantIndex + 1);
    }

    recallSum += matchedIds.size / expectedSet.size;
    let pass = matchedIds.size === expectedSet.size;

    const expectedEvidence = testCase.evidence;
    if (expectedEvidence !== undefined) {
      evidenceTotal += 1;
      const hasEvidence = hits.some(
        (hit) =>
          expectedSet.has(hit.id) && hit.excerpt.includes(expectedEvidence),
      );
      if (hasEvidence) {
        evidenceHits += 1;
      }
      pass = pass && hasEvidence;
    }

    caseResults.push({ hits, pass, ms });
  }

  return {
    hitRate: positiveTotal === 0 ? null : hitCount / positiveTotal,
    recall: positiveTotal === 0 ? null : recallSum / positiveTotal,
    mrr: positiveTotal === 0 ? null : mrrSum / positiveTotal,
    evidenceRate: evidenceTotal === 0 ? null : evidenceHits / evidenceTotal,
    abstentionRate:
      abstentionTotal === 0 ? null : abstentionHits / abstentionTotal,
    buildMs,
    p50Ms: percentile(durations, 50),
    p95Ms: percentile(durations, 95),
    cases: caseResults,
  };
}
