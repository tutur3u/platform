import 'server-only';

import {
  OfficeAssistError,
  type SheetsFormulaBounds,
  type SheetsFormulaCandidate,
  sheetsFormulaModelOutputSchema,
} from './contracts';
import { validateFormulaSource } from './formula-validation';

export function prepareSheetsFormulaCandidates(
  rawOutput: unknown,
  bounds: SheetsFormulaBounds | undefined,
  maxCandidates: number
): SheetsFormulaCandidate[] {
  const parsed = sheetsFormulaModelOutputSchema.safeParse(rawOutput);
  if (!parsed.success) {
    throw new OfficeAssistError('INVALID_OUTPUT', 502);
  }

  const candidates: SheetsFormulaCandidate[] = [];
  const seenSources = new Set<string>();

  for (const rawCandidate of parsed.data.candidates) {
    const validation = validateFormulaSource(rawCandidate.source, bounds);
    if (!validation.valid) continue;
    if (seenSources.has(validation.source)) continue;
    seenSources.add(validation.source);

    candidates.push({
      id: `sheet-formula-${candidates.length + 1}`,
      source: validation.source,
      explanation: rawCandidate.explanation,
      functions: validation.functions,
      referenceCost: validation.referenceCost,
    });

    if (candidates.length >= maxCandidates) break;
  }

  if (candidates.length === 0) {
    throw new OfficeAssistError('INVALID_OUTPUT', 502);
  }

  return candidates;
}
