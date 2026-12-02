import { ThinkingLevel } from '@google/genai';
import type { LiveMode } from '@tuturuuu/internal-api';

import { LIVE_MODELS, PREFERRED_FLASH_LIVE_MODEL } from './model-ids';

export { LIVE_MODELS, PREFERRED_FLASH_LIVE_MODEL } from './model-ids';

export function getLiveThinkingConfig(model: string, level?: ThinkingLevel) {
  if (model === LIVE_MODELS.flash) return {};
  return {
    thinkingConfig: {
      thinkingLevel:
        model === LIVE_MODELS.pro
          ? !level || level === ThinkingLevel.MINIMAL
            ? ThinkingLevel.HIGH
            : level
          : (level ?? ThinkingLevel.MINIMAL),
    },
  };
}

export function getLiveModeScope(mode: LiveMode, model: string) {
  const version = model === LIVE_MODELS[mode] ? '3.8' : model;
  return `assistant:web-dashboard:${version}:${mode}`;
}

export function getLiveContextWindowCompression(model: string) {
  const expandedContext =
    model === LIVE_MODELS.flash ||
    model === LIVE_MODELS.pro ||
    model === PREFERRED_FLASH_LIVE_MODEL;
  return {
    triggerTokens: expandedContext ? '100000' : '25000',
    slidingWindow: { targetTokens: expandedContext ? '64000' : '8000' },
  };
}
