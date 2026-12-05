import {
  isModelAllowed,
  PipelineInputError,
  researchInputLimits,
  type ExtractionCandidate,
  type ModelCall,
  type ModelDescriptor,
  type ModelHost,
  type ModelRouter,
  type SourcePage,
} from '@tuturuuu/research-core';

/**
 * A deterministic, rule-based extractor that runs on the local machine with no
 * network and no model weights. It is the reference floor every real model
 * must beat, and it lets `ttr research bench run` work offline. It is not an
 * AI model and is never an oracle: it never sees the ground truth.
 */
export const baselineModelId = 'lumen-lexical-baseline';
export const baselinePromptVersion = 'lumen-lexical-v1';

const namePattern =
  /\p{Lu}[\p{L}'&.-]*(?:\s+(?:of|and|&|\p{Lu}[\p{L}'&.-]*)){0,4}\s+\p{Lu}[\p{L}'&.-]*|\b[A-Z]{2,}[-]?\d{3,}\b|\b\d{8,}\b/gu;

function segments(text: string): string[] {
  return text
    .split(/\n+|(?<=[.!?])\s+(?=\S)/u)
    .map((segment) => segment.trim())
    .filter((segment) => segment.length >= 20 && segment.length <= 600);
}

function entities(segment: string): { name: string; kind: string }[] {
  const found: { name: string; kind: string }[] = [];
  for (const match of segment.matchAll(namePattern)) {
    const name = match[0].trim();
    if (found.some((entity) => entity.name === name)) continue;
    found.push({ name, kind: /\d/.test(name) ? 'code' : 'name' });
    if (found.length >= researchInputLimits.entitiesPerFact) break;
  }
  return found;
}

function occursOnce(text: string, quote: string): boolean {
  const first = text.indexOf(quote);
  return first >= 0 && text.indexOf(quote, first + 1) < 0;
}

/**
 * The baseline has no default host: the operator names the machine it runs on
 * (with its real host kind) in the bench config, and the project allowlist
 * must list it on that host like any other model.
 */
export class LexicalBaselineRouter implements ModelRouter {
  private readonly descriptor: ModelDescriptor;

  constructor(readonly host: ModelHost) {
    this.descriptor = {
      id: baselineModelId,
      host,
      purpose: 'extract',
      // Our own code with no weights or upstream provider: open by construction.
      openness: 'open',
      // It runs where the CLI runs, so it never serves the Cloudflare test space.
      boundaries: ['our-machines', 'client-machines'],
    };
  }

  private check(call: ModelCall, purpose: 'extract' | 'embed'): void {
    if (
      call.modelId !== baselineModelId ||
      call.hostId !== this.host.id ||
      !isModelAllowed(
        call.policy,
        { ...this.descriptor, purpose },
        call.boundary,
        purpose
      )
    )
      throw new PipelineInputError('Research model or host is unavailable');
  }

  async extract(
    call: ModelCall,
    pages: readonly SourcePage[]
  ): Promise<ExtractionCandidate[]> {
    this.check(call, 'extract');
    const candidates: ExtractionCandidate[] = [];
    for (const { page, text } of pages) {
      for (const segment of segments(text)) {
        if (candidates.length >= researchInputLimits.candidates)
          return candidates;
        const found = entities(segment);
        if (!/\d/.test(segment) && found.length < 2) continue;
        if (!occursOnce(text, segment)) continue;
        candidates.push({
          claim: segment,
          confidence: 0.5,
          page,
          quote: segment,
          entities: found,
          relations: found.slice(1).map((_, index) => ({
            from: index,
            to: index + 1,
            relation: 'related_to',
          })),
        });
      }
    }
    return candidates;
  }

  async embed(call: ModelCall, text: string): Promise<number[]> {
    this.check(call, 'embed');
    const vector = new Array<number>(8).fill(0);
    for (let index = 0; index < text.length; index++)
      vector[index % 8] = (vector[index % 8] ?? 0) + text.charCodeAt(index);
    return vector;
  }
}
