import { toast } from '@tuturuuu/ui/sonner';

/** Notice an AI response carries when Mira used the automatic model. */
export const MODEL_FALLBACK_NOTICE = 'model_fallback_used';

export function usedModelFallback(response: unknown) {
  if (!response || typeof response !== 'object' || !('notices' in response))
    return false;
  const { notices } = response;
  return Array.isArray(notices) && notices.includes(MODEL_FALLBACK_NOTICE);
}

/** A calm, non-blocking note on the response that used the fallback. */
export function showModelFallbackNotice(response: unknown, message: string) {
  if (usedModelFallback(response))
    toast.info(message, { id: MODEL_FALLBACK_NOTICE });
}
