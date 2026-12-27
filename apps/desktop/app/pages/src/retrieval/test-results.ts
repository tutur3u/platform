import type { Method } from './types';

/**
 * Questions each choice got fully right on the three built-in sets, taking the first three results and
 * without related-records vectors. A test keeps these equal to a fresh run. Classic is left out: Ask
 * also gives it recent and related records, which these small sets cannot measure.
 */
export const TEST_QUESTIONS = 15;
export const TEST_RESULTS: Partial<Record<Method, number>> = { lexical: 12, outline: 12, hybrid: 13 };
