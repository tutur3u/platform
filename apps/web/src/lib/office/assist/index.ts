import 'server-only';

export {
  APPROVED_FORMULA_LIMITS,
  OFFICE_ASSIST_LIMITS,
  type OfficeAssistCallOptions,
  OfficeAssistError,
  type OfficeAssistErrorCode,
  type OfficeAssistErrorStatus,
  type OfficeAssistModel,
  type OfficeAssistUsage,
  type SheetsFormulaBounds,
  type SheetsFormulaCandidate,
  type SheetsFormulaHeader,
  type SheetsFormulaRequest,
  type SheetsFormulaSuggestionResult,
  type SlidesDeckCandidate,
  type SlidesDeckSlideCandidate,
  type SlidesDeckSuggestionResult,
  type SlidesOutlineRequest,
  sheetsFormulaRequestSchema,
  slidesOutlineRequestSchema,
} from './contracts';
export {
  APPROVED_FORMULA_FUNCTIONS,
  type FormulaValidationResult,
  validateFormulaSource,
} from './formula-validation';
export {
  createOfficeAssistService,
  type OfficeAssistService,
  type OfficeAssistServiceDependencies,
  suggestSheetsFormula,
  suggestSlidesDeck,
} from './service';
