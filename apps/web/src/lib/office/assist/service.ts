import 'server-only';

import { parseMarkdownDeck } from '@tuturuuu/office-slides-core/markdown';
import {
  generateText,
  type LanguageModelUsage,
  NoObjectGeneratedError,
  Output,
} from 'ai';
import {
  assertInjectedModel,
  normalizeAssistUsage,
  OFFICE_ASSIST_LIMITS,
  type OfficeAssistCallOptions,
  OfficeAssistError,
  type OfficeAssistModel,
  resolveMaxOutputTokens,
  type SheetsFormulaSuggestionResult,
  type SlidesDeckSuggestionResult,
  sheetsFormulaModelOutputSchema,
  sheetsFormulaRequestSchema,
  slidesDeckModelOutputSchema,
  slidesOutlineRequestSchema,
} from './contracts';
import {
  buildSheetsFormulaPrompt,
  buildSlidesDeckPrompt,
  SHEETS_FORMULA_SYSTEM_PROMPT,
  SLIDES_DECK_SYSTEM_PROMPT,
} from './prompts';
import { prepareSheetsFormulaCandidates } from './sheets';
import { prepareSlidesDeckCandidates } from './slides';

export type OfficeAssistGenerate = (options: {
  model: OfficeAssistModel;
  system: string;
  prompt: string;
  output: ReturnType<typeof Output.object<unknown>>;
  maxOutputTokens: number;
  maxRetries: number;
  abortSignal?: AbortSignal;
  telemetry: {
    isEnabled: boolean;
    recordInputs: boolean;
    recordOutputs: boolean;
  };
}) => Promise<{ output: unknown; totalUsage: LanguageModelUsage }>;

export interface OfficeAssistServiceDependencies {
  readonly model: OfficeAssistModel;
  readonly generateText?: OfficeAssistGenerate;
}

export interface OfficeAssistService {
  suggestSlidesDeck(
    rawInput: unknown,
    options?: OfficeAssistCallOptions
  ): Promise<SlidesDeckSuggestionResult>;
  suggestSheetsFormula(
    rawInput: unknown,
    options?: OfficeAssistCallOptions
  ): Promise<SheetsFormulaSuggestionResult>;
}

async function runStructuredGeneration(params: {
  readonly runGenerate: OfficeAssistGenerate;
  readonly model: OfficeAssistModel;
  readonly system: string;
  readonly prompt: string;
  readonly schema:
    | typeof slidesDeckModelOutputSchema
    | typeof sheetsFormulaModelOutputSchema;
  readonly maxOutputTokens: number;
  readonly signal?: AbortSignal;
}) {
  if (params.signal?.aborted) {
    throw new OfficeAssistError('CANCELLED', 499);
  }

  try {
    return await params.runGenerate({
      model: params.model,
      system: params.system,
      prompt: params.prompt,
      output: Output.object<unknown>({ schema: params.schema }),
      maxOutputTokens: params.maxOutputTokens,
      maxRetries: 0,
      abortSignal: params.signal,
      telemetry: {
        isEnabled: false,
        recordInputs: false,
        recordOutputs: false,
      },
    });
  } catch (error) {
    if (params.signal?.aborted) {
      throw new OfficeAssistError('CANCELLED', 499, { cause: error });
    }
    if (NoObjectGeneratedError.isInstance(error)) {
      throw new OfficeAssistError('INVALID_OUTPUT', 502, { cause: error });
    }
    throw new OfficeAssistError('GENERATION_FAILED', 502, { cause: error });
  }
}

/**
 * Creates a provider-injected Mira Office suggestion service.
 * Callers retain auth, credit/billing admission, model routing, and document writes.
 */
export function createOfficeAssistService(
  dependencies: OfficeAssistServiceDependencies
): OfficeAssistService {
  assertInjectedModel(dependencies.model);
  const runGenerate = dependencies.generateText ?? generateText;

  return {
    async suggestSlidesDeck(rawInput, options) {
      const parsed = slidesOutlineRequestSchema.safeParse(rawInput);
      if (!parsed.success) {
        throw new OfficeAssistError('INVALID_INPUT', 400);
      }

      const input = parsed.data;
      if (
        input.existingDeckMarkdown &&
        parseMarkdownDeck(input.existingDeckMarkdown).length >
          OFFICE_ASSIST_LIMITS.slides.maxSlides
      ) {
        throw new OfficeAssistError('INVALID_INPUT', 400);
      }

      const maxOutputTokens = resolveMaxOutputTokens(
        options?.maxOutputTokens,
        OFFICE_ASSIST_LIMITS.slides.defaultMaxOutputTokens,
        OFFICE_ASSIST_LIMITS.slides.hardMaxOutputTokens
      );
      const maxCandidates = input.maxCandidates ?? 1;

      const result = await runStructuredGeneration({
        runGenerate,
        model: dependencies.model,
        system: SLIDES_DECK_SYSTEM_PROMPT,
        prompt: buildSlidesDeckPrompt(input, maxCandidates),
        schema: slidesDeckModelOutputSchema,
        maxOutputTokens,
        signal: options?.signal,
      });

      const candidates = prepareSlidesDeckCandidates(
        result.output,
        maxCandidates
      );

      return {
        kind: 'slides_deck',
        applied: false,
        requiresExplicitApply: true,
        candidates,
        usage: normalizeAssistUsage(result.totalUsage),
      };
    },

    async suggestSheetsFormula(rawInput, options) {
      const parsed = sheetsFormulaRequestSchema.safeParse(rawInput);
      if (!parsed.success) {
        throw new OfficeAssistError('INVALID_INPUT', 400);
      }

      const input = parsed.data;
      const maxOutputTokens = resolveMaxOutputTokens(
        options?.maxOutputTokens,
        OFFICE_ASSIST_LIMITS.sheets.defaultMaxOutputTokens,
        OFFICE_ASSIST_LIMITS.sheets.hardMaxOutputTokens
      );
      const maxCandidates = input.maxCandidates ?? 1;

      const result = await runStructuredGeneration({
        runGenerate,
        model: dependencies.model,
        system: SHEETS_FORMULA_SYSTEM_PROMPT,
        prompt: buildSheetsFormulaPrompt(input, maxCandidates),
        schema: sheetsFormulaModelOutputSchema,
        maxOutputTokens,
        signal: options?.signal,
      });

      const candidates = prepareSheetsFormulaCandidates(
        result.output,
        input.sheetBounds,
        maxCandidates
      );

      return {
        kind: 'sheets_formula',
        applied: false,
        requiresExplicitApply: true,
        targetCell: input.targetCell ?? null,
        candidates,
        usage: normalizeAssistUsage(result.totalUsage),
      };
    },
  };
}

export async function suggestSlidesDeck(
  params: OfficeAssistCallOptions & {
    readonly model: OfficeAssistModel;
    readonly input: unknown;
  }
): Promise<SlidesDeckSuggestionResult> {
  return createOfficeAssistService({ model: params.model }).suggestSlidesDeck(
    params.input,
    {
      maxOutputTokens: params.maxOutputTokens,
      signal: params.signal,
    }
  );
}

export async function suggestSheetsFormula(
  params: OfficeAssistCallOptions & {
    readonly model: OfficeAssistModel;
    readonly input: unknown;
  }
): Promise<SheetsFormulaSuggestionResult> {
  return createOfficeAssistService({
    model: params.model,
  }).suggestSheetsFormula(params.input, {
    maxOutputTokens: params.maxOutputTokens,
    signal: params.signal,
  });
}
