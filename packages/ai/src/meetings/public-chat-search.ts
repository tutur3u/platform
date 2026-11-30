import { APICallError, generateText, type LanguageModel, tool } from 'ai';
import { z } from 'zod';
import { createGoogleSearchToolSet } from '../tools/google-search-tool';
import {
  type MeetCitationSource,
  resolveMeetCitations,
} from './chat-citations';
import type { MeetGenerationStep } from './chat-generation-usage';
import { selectMeetSources } from './chat-source-footer';

export const SEARCH_GROUNDING_UNAVAILABLE = 'search_grounding_unavailable';

function groundingRejected(error: unknown) {
  if (
    !APICallError.isInstance(error) ||
    (error.statusCode !== 400 && error.statusCode !== 403)
  )
    return false;
  const diagnostic = error.message + ' ' + (error.responseBody ?? '');
  return (
    /grounding|google[_ ]search/i.test(diagnostic) &&
    /not supported|unsupported|not available|unavailable|not enabled|billing|tier|disabled/i.test(
      diagnostic
    )
  );
}

/** Search receives only the explicit public question, never the room history. */
export function publicMeetSearch(
  model: LanguageModel,
  maxOutputTokens: number,
  signal: AbortSignal,
  question: string,
  privateTerms: string[] = [],
  beforeSearch?: () => Promise<void>,
  recordTiming?: (phase: string, elapsedMs: number) => void
) {
  const steps: MeetGenerationStep[] = [];
  const sources: MeetCitationSource[] = [];
  let searched = false;
  let groundedAnswer = '';
  let denied = false;
  return {
    steps,
    sources,
    answer: () => groundedAnswer,
    unavailable: () => searched && !denied && sources.length === 0,
    groundingDenied: () => denied,
    tool: tool({
      description:
        'Search Google for the requester’s explicit public question. No chat-history search or custom query is accepted. One provider attempt per answer.',
      inputSchema: z.object({}),
      execute: async () => {
        const query = question
          .replace(/@(tuturuuu|ttr)\b/giu, '')
          .trim()
          .slice(0, 2000);
        const normalize = (value: string) =>
          value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
        const words = new Set(normalize(query).split(/[^\p{L}\p{N}]+/u));
        const privateWords = privateTerms
          .flatMap((term) => normalize(term).split(/[^\p{L}\p{N}]+/u))
          .filter((word) => word.length > 0);
        if (
          !query ||
          privateWords.some(
            (word) =>
              words.has(word) ||
              (/\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Hangul}/u.test(
                word
              ) &&
                normalize(query).includes(word))
          )
        )
          return {
            error:
              'Search omitted because this question contains a participant name or room detail. Ask a public question without private meeting information.',
          };
        if (searched)
          return {
            error:
              'The search attempt for this answer has already been used. Ask a follow-up to try again.',
          };
        searched = true;
        await beforeSearch?.();
        steps.push({}); // A failed provider attempt has unknown usage, never zero cost.
        const started = performance.now();
        const result = await generateText({
          model,
          tools: createGoogleSearchToolSet(),
          prompt: `Search the public web for this query and answer with cited sources: ${JSON.stringify(query)}`,
          maxOutputTokens,
          maxRetries: 0,
          abortSignal: signal,
        })
          .catch((error: unknown) => {
            if (groundingRejected(error)) {
              denied = true;
              steps.pop(); // Explicit provider rejection performed no generation.
              console.warn('Meet Mira Google Search request failed', {
                code: SEARCH_GROUNDING_UNAVAILABLE,
              });
              return null;
            }
            console.warn('Meet Mira Google Search request failed');
            throw error;
          })
          .finally(() => {
            recordTiming?.(
              'google_search_provider',
              performance.now() - started
            );
          });
        if (!result)
          return {
            code: SEARCH_GROUNDING_UNAVAILABLE,
            error: SEARCH_GROUNDING_UNAVAILABLE,
          };
        steps.length = 0;
        sources.push(
          ...selectMeetSources(
            result.sources
              .filter((source) => source.sourceType === 'url')
              .filter((source) => {
                try {
                  return ['https:', 'http:'].includes(
                    new URL(source.url).protocol
                  );
                } catch {
                  return false;
                }
              })
          )
        );
        steps.push(
          ...result.steps.map((step, index) => ({
            ...step,
            toolCalls:
              sources.length && index === result.steps.length - 1
                ? [...(step.toolCalls ?? []), { toolName: 'google_search' }]
                : step.toolCalls,
          }))
        );
        if (!sources.length)
          return {
            error:
              'Google did not return grounded sources for this question. No verified web answer is available.',
          };
        groundedAnswer = resolveMeetCitations(result.text, sources).trim();
        return {
          answer: groundedAnswer,
          sources: [
            ...new Map(
              sources.map(({ url, title }) => [url, { url, title }])
            ).values(),
          ],
        };
      },
    }),
  };
}
