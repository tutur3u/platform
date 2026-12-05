import {
  researchInputLimits,
  type ExtractionCandidate,
} from '@tuturuuu/research-core';

type JsonRecord = Record<string, unknown>;
const isObject = (value: unknown): value is JsonRecord =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const textWithin = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length <= max && value.trim().length > 0;
const numberWithin = (value: unknown, max: number): value is number =>
  typeof value === 'number' &&
  Number.isSafeInteger(value) &&
  value >= 0 &&
  value <= max;

export const extractionSchema = {
  type: 'object',
  required: ['facts'],
  additionalProperties: false,
  properties: {
    facts: {
      type: 'array',
      maxItems: researchInputLimits.candidates,
      items: {
        type: 'object',
        required: [
          'claim',
          'confidence',
          'page',
          'quote',
          'entities',
          'relations',
        ],
        additionalProperties: false,
        properties: {
          claim: { type: 'string', maxLength: 400 },
          confidence: { type: 'number', minimum: 0, maximum: 1 },
          page: { type: 'integer', minimum: 1 },
          quote: { type: 'string', maxLength: 350 },
          entities: {
            type: 'array',
            maxItems: researchInputLimits.entitiesPerFact,
            items: {
              type: 'object',
              required: ['name', 'kind'],
              properties: {
                name: { type: 'string', maxLength: 100 },
                kind: { type: 'string', maxLength: 50 },
              },
            },
          },
          relations: {
            type: 'array',
            maxItems: researchInputLimits.relationsPerFact,
            items: {
              type: 'object',
              required: ['from', 'to', 'relation'],
              properties: {
                from: { type: 'integer', minimum: 0 },
                to: { type: 'integer', minimum: 0 },
                relation: { type: 'string', maxLength: 100 },
              },
            },
          },
        },
      },
    },
  },
};

function parseCandidate(value: unknown): ExtractionCandidate | null {
  if (!isObject(value)) return null;
  const { claim, confidence, page, quote, entities, relations } = value;
  if (
    !textWithin(claim, 400) ||
    !textWithin(quote, 350) ||
    !numberWithin(page, Number.MAX_SAFE_INTEGER) ||
    page < 1 ||
    typeof confidence !== 'number' ||
    !Number.isFinite(confidence) ||
    confidence < 0 ||
    confidence > 1 ||
    !Array.isArray(entities) ||
    entities.length > researchInputLimits.entitiesPerFact ||
    !Array.isArray(relations) ||
    relations.length > researchInputLimits.relationsPerFact
  )
    return null;
  const parsedEntities: { name: string; kind: string }[] = [];
  for (const entry of entities as unknown[]) {
    if (
      !isObject(entry) ||
      !textWithin(entry.name, 100) ||
      !textWithin(entry.kind, 50)
    )
      return null;
    parsedEntities.push({ name: entry.name.trim(), kind: entry.kind.trim() });
  }
  const parsedRelations: { from: number; to: number; relation: string }[] = [];
  for (const entry of relations as unknown[]) {
    if (
      !isObject(entry) ||
      !numberWithin(entry.from, parsedEntities.length - 1) ||
      !numberWithin(entry.to, parsedEntities.length - 1) ||
      !textWithin(entry.relation, 100)
    )
      return null;
    parsedRelations.push({
      from: entry.from,
      to: entry.to,
      relation: entry.relation.trim(),
    });
  }
  return {
    claim: claim.trim(),
    confidence,
    page,
    quote,
    entities: parsedEntities,
    relations: parsedRelations,
  };
}

export function parseExtraction(content: unknown): ExtractionCandidate[] {
  const value: unknown =
    typeof content === 'string' ? JSON.parse(content) : content;
  if (
    !isObject(value) ||
    !Array.isArray(value.facts) ||
    value.facts.length > researchInputLimits.candidates
  ) {
    throw new TypeError('Invalid extraction response');
  }
  return (value.facts as unknown[]).map((fact) => {
    const candidate = parseCandidate(fact);
    if (!candidate) throw new TypeError('Invalid extraction candidate');
    return candidate;
  });
}
