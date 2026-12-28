import { fastGoogleThinkingConfig } from '../chat/google/reasoning-settings';

/**
 * Callers set a token budget. Newer models take a level instead, so the budget
 * is translated; without one the model uses the least thinking it accepts.
 */
export function generateThinkingConfig(
  model: string,
  options: { includeThoughts?: boolean; thinkingBudget?: number }
) {
  const includeThoughts = options.includeThoughts ?? false;
  const budget = options.thinkingBudget || 0;
  const least = fastGoogleThinkingConfig(model);

  if (!least || 'thinkingBudget' in least) {
    return { includeThoughts, thinkingBudget: budget };
  }
  if (budget === 0) return { includeThoughts, ...least };
  // -1 lets the model decide, which is what leaving the level out does.
  if (budget < 0) return { includeThoughts };
  const thinkingLevel =
    budget <= 1024 ? 'low' : budget <= 8192 ? 'medium' : 'high';
  return { includeThoughts, thinkingLevel } as const;
}
