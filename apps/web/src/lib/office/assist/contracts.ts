import 'server-only';

import { FORMULA_LIMITS } from '@tuturuuu/office-sheets-core/formula-policy';
import { parseAddress, parseColumn } from '@tuturuuu/office-sheets-core/grid';
import type { SlidesContent } from '@tuturuuu/office-slides-core/content';
import type { LanguageModel } from 'ai';
import { z } from 'zod';

export type OfficeAssistModel = Exclude<LanguageModel, string>;

export const APPROVED_FORMULA_LIMITS = FORMULA_LIMITS;

export const OFFICE_ASSIST_LIMITS = Object.freeze({
  maxCandidates: 3,
  slides: Object.freeze({
    maxOutlineChars: 8_000,
    maxContextTitleChars: 200,
    maxDeckChars: 32_000,
    maxSlides: 24,
    maxSlideMarkdownChars: 4_000,
    maxSpeakerNotesChars: 2_000,
    defaultMaxOutputTokens: 4_096,
    hardMaxOutputTokens: 8_192,
  }),
  sheets: Object.freeze({
    maxPromptChars: 2_000,
    maxSheetContextChars: 4_000,
    maxHeaderColumns: APPROVED_FORMULA_LIMITS.columns,
    maxHeaderNameChars: 120,
    maxSampleRows: 10,
    maxSampleCellChars: 200,
    maxFormulaChars: APPROVED_FORMULA_LIMITS.formulaLength,
    maxFormulaRows: APPROVED_FORMULA_LIMITS.rows,
    maxFormulaColumns: APPROVED_FORMULA_LIMITS.columns,
    maxFormulaRangeCells: APPROVED_FORMULA_LIMITS.rangeCells,
    maxFormulaReferencedCells: APPROVED_FORMULA_LIMITS.referencedCells,
    maxExplanationChars: 400,
    defaultMaxOutputTokens: 1_024,
    hardMaxOutputTokens: 2_048,
  }),
});

export type OfficeAssistErrorCode =
  | 'INVALID_INPUT'
  | 'CANCELLED'
  | 'GENERATION_FAILED'
  | 'INVALID_OUTPUT';

export type OfficeAssistErrorStatus = 400 | 499 | 502;

export class OfficeAssistError extends Error {
  readonly code: OfficeAssistErrorCode;
  readonly status: OfficeAssistErrorStatus;

  constructor(
    code: OfficeAssistErrorCode,
    status: OfficeAssistErrorStatus,
    options?: ErrorOptions
  ) {
    super(code, options);
    this.name = 'OfficeAssistError';
    this.code = code;
    this.status = status;
  }
}

export interface OfficeAssistUsage {
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  readonly reasoningTokens: number | null;
}

export interface OfficeAssistCallOptions {
  readonly maxOutputTokens?: number;
  readonly signal?: AbortSignal;
}

export const slidesOutlineRequestSchema = z
  .object({
    outline: z
      .string()
      .trim()
      .min(1)
      .max(OFFICE_ASSIST_LIMITS.slides.maxOutlineChars),
    deckTitle: z
      .string()
      .trim()
      .min(1)
      .max(OFFICE_ASSIST_LIMITS.slides.maxContextTitleChars)
      .optional(),
    existingDeckMarkdown: z
      .string()
      .max(OFFICE_ASSIST_LIMITS.slides.maxDeckChars)
      .optional(),
    maxCandidates: z
      .number()
      .int()
      .min(1)
      .max(OFFICE_ASSIST_LIMITS.maxCandidates)
      .optional(),
  })
  .strict();

export type SlidesOutlineRequest = z.infer<typeof slidesOutlineRequestSchema>;

const sheetBoundsSchema = z
  .object({
    columnCount: z.number().int().min(1).max(APPROVED_FORMULA_LIMITS.columns),
    rowCount: z.number().int().min(1).max(APPROVED_FORMULA_LIMITS.rows),
  })
  .strict();

export type SheetsFormulaBounds = z.infer<typeof sheetBoundsSchema>;

const sheetHeaderSchema = z
  .object({
    column: z
      .string()
      .trim()
      .regex(/^[A-Za-z]{1,3}$/),
    label: z
      .string()
      .trim()
      .min(1)
      .max(OFFICE_ASSIST_LIMITS.sheets.maxHeaderNameChars),
  })
  .strict();

export type SheetsFormulaHeader = z.infer<typeof sheetHeaderSchema>;

const sampleCellSchema = z.union([
  z.string().max(OFFICE_ASSIST_LIMITS.sheets.maxSampleCellChars),
  z.number().finite(),
  z.boolean(),
  z.null(),
]);

export const sheetsFormulaRequestSchema = z
  .object({
    prompt: z
      .string()
      .trim()
      .min(1)
      .max(OFFICE_ASSIST_LIMITS.sheets.maxPromptChars),
    targetCell: z
      .string()
      .trim()
      .regex(/^\$?[A-Za-z]{1,3}\$?[1-9][0-9]{0,4}$/)
      .optional(),
    activeSheetName: z
      .string()
      .trim()
      .min(1)
      .max(31)
      .regex(/^[A-Z_][A-Z0-9_. ]{0,30}$/i)
      .optional(),
    sheetBounds: sheetBoundsSchema.optional(),
    headers: z
      .array(sheetHeaderSchema)
      .max(OFFICE_ASSIST_LIMITS.sheets.maxHeaderColumns)
      .optional(),
    sampleRows: z
      .array(z.record(z.string().regex(/^[A-Za-z]{1,3}$/), sampleCellSchema))
      .max(OFFICE_ASSIST_LIMITS.sheets.maxSampleRows)
      .optional(),
    maxCandidates: z
      .number()
      .int()
      .min(1)
      .max(OFFICE_ASSIST_LIMITS.maxCandidates)
      .optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const columnLimit =
      value.sheetBounds?.columnCount ?? APPROVED_FORMULA_LIMITS.columns;
    const rowLimit =
      value.sheetBounds?.rowCount ?? APPROVED_FORMULA_LIMITS.rows;

    if (value.targetCell) {
      const address = parseAddress(value.targetCell);
      if (
        !address ||
        address.column >= columnLimit ||
        address.row >= rowLimit
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['targetCell'],
          message: 'targetCell exceeds sheet bounds',
        });
      }
    }

    if (value.headers) {
      for (const [index, header] of value.headers.entries()) {
        const column = parseColumn(header.column);
        if (column === null || column >= columnLimit) {
          ctx.addIssue({
            code: 'custom',
            path: ['headers', index, 'column'],
            message: 'header column exceeds sheet bounds',
          });
        }
      }
    }

    if (value.sampleRows) {
      for (const [rowIndex, row] of value.sampleRows.entries()) {
        for (const key of Object.keys(row)) {
          const column = parseColumn(key);
          if (column === null || column >= columnLimit) {
            ctx.addIssue({
              code: 'custom',
              path: ['sampleRows', rowIndex, key],
              message: 'sample row column exceeds sheet bounds',
            });
          }
        }
      }
    }

    const serializedContextLength = JSON.stringify({
      targetCell: value.targetCell ?? null,
      activeSheetName: value.activeSheetName ?? null,
      sheetBounds: value.sheetBounds ?? null,
      headers: value.headers ?? null,
      sampleRows: value.sampleRows ?? null,
    }).length;
    if (
      serializedContextLength > OFFICE_ASSIST_LIMITS.sheets.maxSheetContextChars
    ) {
      ctx.addIssue({
        code: 'custom',
        message: 'sheet context exceeds maximum length',
      });
    }
  });

export type SheetsFormulaRequest = z.infer<typeof sheetsFormulaRequestSchema>;

export const slidesDeckModelOutputSchema = z.object({
  candidates: z
    .array(
      z.object({
        title: z
          .string()
          .trim()
          .min(1)
          .max(OFFICE_ASSIST_LIMITS.slides.maxContextTitleChars),
        slides: z
          .array(
            z.object({
              markdown: z
                .string()
                .trim()
                .min(1)
                .max(OFFICE_ASSIST_LIMITS.slides.maxSlideMarkdownChars),
              speakerNotes: z
                .string()
                .trim()
                .max(OFFICE_ASSIST_LIMITS.slides.maxSpeakerNotesChars)
                .optional(),
            })
          )
          .min(1)
          .max(OFFICE_ASSIST_LIMITS.slides.maxSlides),
      })
    )
    .min(1)
    .max(OFFICE_ASSIST_LIMITS.maxCandidates),
});

export const sheetsFormulaModelOutputSchema = z.object({
  candidates: z
    .array(
      z.object({
        source: z
          .string()
          .trim()
          .min(2)
          .max(OFFICE_ASSIST_LIMITS.sheets.maxFormulaChars),
        explanation: z
          .string()
          .trim()
          .min(1)
          .max(OFFICE_ASSIST_LIMITS.sheets.maxExplanationChars),
      })
    )
    .min(1)
    .max(OFFICE_ASSIST_LIMITS.maxCandidates),
});

export interface SlidesDeckSlideCandidate {
  readonly markdown: string;
  readonly speakerNotes: string;
}

export interface SlidesDeckCandidate {
  readonly id: string;
  readonly title: string;
  readonly markdown: string;
  readonly content: SlidesContent;
  readonly slideCount: number;
  readonly slides: readonly SlidesDeckSlideCandidate[];
}

export interface SlidesDeckSuggestionResult {
  readonly kind: 'slides_deck';
  readonly applied: false;
  readonly requiresExplicitApply: true;
  readonly candidates: readonly SlidesDeckCandidate[];
  readonly usage: OfficeAssistUsage;
}

export interface SheetsFormulaCandidate {
  readonly id: string;
  readonly source: string;
  readonly explanation: string;
  readonly functions: readonly string[];
  readonly referenceCost: number;
}

export interface SheetsFormulaSuggestionResult {
  readonly kind: 'sheets_formula';
  readonly applied: false;
  readonly requiresExplicitApply: true;
  readonly targetCell: string | null;
  readonly candidates: readonly SheetsFormulaCandidate[];
  readonly usage: OfficeAssistUsage;
}

export function assertInjectedModel(
  model: unknown
): asserts model is OfficeAssistModel {
  if (
    typeof model !== 'object' ||
    model === null ||
    !('specificationVersion' in model) ||
    !('doGenerate' in model) ||
    typeof model.doGenerate !== 'function'
  ) {
    throw new OfficeAssistError('INVALID_INPUT', 400);
  }
}

export function resolveMaxOutputTokens(
  requested: number | undefined,
  defaultTokens: number,
  hardMaxTokens: number
): number {
  if (requested === undefined) return defaultTokens;
  if (
    !Number.isSafeInteger(requested) ||
    requested < 1 ||
    requested > hardMaxTokens
  ) {
    throw new OfficeAssistError('INVALID_INPUT', 400);
  }
  return requested;
}

export function normalizeAssistUsage(
  usage:
    | {
        readonly inputTokens?: number | undefined;
        readonly outputTokens?: number | undefined;
        readonly outputTokenDetails?: {
          readonly reasoningTokens?: number | undefined;
        };
      }
    | undefined
): OfficeAssistUsage {
  const inputTokens =
    typeof usage?.inputTokens === 'number' &&
    Number.isSafeInteger(usage.inputTokens) &&
    usage.inputTokens >= 0
      ? usage.inputTokens
      : null;
  const outputTokens =
    typeof usage?.outputTokens === 'number' &&
    Number.isSafeInteger(usage.outputTokens) &&
    usage.outputTokens >= 0
      ? usage.outputTokens
      : null;
  const reasoning = usage?.outputTokenDetails?.reasoningTokens;
  const reasoningTokens =
    typeof reasoning === 'number' &&
    Number.isSafeInteger(reasoning) &&
    reasoning >= 0
      ? reasoning
      : null;

  return { inputTokens, outputTokens, reasoningTokens };
}
