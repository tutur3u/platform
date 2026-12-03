import { isGoogleSearchToolName } from '../../tools/google-search-events';
import { supportsGeminiGoogleSearch } from '../../tools/google-search-tool';

type SearchCall = { toolName?: string; providerExecuted?: boolean };

type GoogleGroundingMetadata = {
  groundingMetadata?: { webSearchQueries?: unknown };
};

type SearchStep = {
  toolCalls?: ReadonlyArray<SearchCall>;
  sources?: ReadonlyArray<unknown>;
  providerMetadata?: {
    google?: GoogleGroundingMetadata;
    googleVertex?: GoogleGroundingMetadata;
    vertex?: GoogleGroundingMetadata;
  };
};

function readSearchQueries(metadata: SearchStep['providerMetadata']) {
  // The Vertex provider writes the same payload under both keys.
  return (
    metadata?.googleVertex?.groundingMetadata?.webSearchQueries ??
    metadata?.vertex?.groundingMetadata?.webSearchQueries ??
    metadata?.google?.groundingMetadata?.webSearchQueries
  );
}

/** Count provider search units, without counting top-level/step metadata twice. */
export function countGoogleSearchQueries(
  model: string,
  response: SearchStep & { steps?: SearchStep[] },
  allToolCalls: ReadonlyArray<SearchCall>
): number {
  if (!supportsGeminiGoogleSearch(model)) return 0;
  const perQuery = /(?:^|\/)gemini-[34](?:[.-]|$)/.test(model);
  const legacyGemini = /(?:^|\/)gemini-[12](?:[.-]|$)/.test(model);
  const countStep = (step: SearchStep): number | null => {
    const raw = readSearchQueries(step.providerMetadata);
    const queries = Array.isArray(raw)
      ? new Set(
          raw
            .filter(
              (query): query is string =>
                typeof query === 'string' && query.trim().length > 0
            )
            .map((query) => query.trim())
        ).size
      : null;
    if (perQuery && queries !== null) return queries;
    const nativeCalls =
      step.toolCalls?.filter(
        (call) =>
          call.toolName === 'server:GOOGLE_SEARCH_WEB' ||
          (isGoogleSearchToolName(call.toolName) &&
            call.providerExecuted === true)
      ).length ?? 0;
    // The Mira function has its own nested reservation.
    const nestedCall = step.toolCalls?.some(
      (call) =>
        call.toolName === 'google_search' && call.providerExecuted !== true
    );
    const units =
      queries || nativeCalls || (!nestedCall && step.sources?.length ? 1 : 0);
    if (!units) return null;
    return legacyGemini ? 1 : nativeCalls || units;
  };
  // Each SDK step is a separate provider prompt; Gemini 2.x uses one unit per
  // grounded prompt, while Gemini 3 and later use its distinct nonempty search queries.
  let observedStep = false;
  const steps =
    response.steps?.reduce((total, step, index) => {
      const finalMetadata = readSearchQueries(response.providerMetadata);
      const stepMetadata = readSearchQueries(step.providerMetadata);
      const effectiveStep =
        index === response.steps!.length - 1 &&
        !Array.isArray(stepMetadata) &&
        Array.isArray(finalMetadata)
          ? { ...step, providerMetadata: response.providerMetadata }
          : step;
      const units = countStep(effectiveStep);
      observedStep ||= units !== null;
      return total + (units ?? 0);
    }, 0) ?? 0;
  return observedStep
    ? steps
    : (countStep({ ...response, toolCalls: allToolCalls }) ?? 0);
}
