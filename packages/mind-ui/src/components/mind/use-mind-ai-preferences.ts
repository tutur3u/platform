'use client';

import { normalizeStableModelId } from '@tuturuuu/ai/credits/model-mapping';
import type { AIModelUI } from '@tuturuuu/types';
import { useEffect, useState } from 'react';
import type { MindAiThinkingMode } from './mind-ai-options';

export type MindAiCreditSource = 'personal' | 'workspace';

const MODEL_STORAGE_KEY_PREFIX = 'mind:ai-model:';
const THINKING_STORAGE_KEY_PREFIX = 'mind:ai-thinking-mode:';
const CREDIT_SOURCE_STORAGE_KEY_PREFIX = 'mind:ai-credit-source:';

function modelFromStorage(value: string | null): AIModelUI | null {
  if (!value) return null;

  try {
    const parsed = JSON.parse(value) as Partial<AIModelUI>;
    if (parsed.value && parsed.provider) {
      const stableValue = normalizeStableModelId(parsed.value);
      const stableLabel =
        parsed.label === 'gemini-3.1-flash-lite-preview'
          ? 'gemini-3.1-flash-lite'
          : parsed.label;

      return {
        label:
          stableLabel ??
          stableValue.split('/').slice(1).join('/') ??
          stableValue,
        provider: parsed.provider,
        value: stableValue,
      };
    }
  } catch {
    return null;
  }

  return null;
}

function thinkingModeFromStorage(value: string | null): MindAiThinkingMode {
  return value === 'thinking' ? 'thinking' : 'fast';
}

function creditSourceFromStorage(value: string | null): MindAiCreditSource {
  return value === 'personal' ? 'personal' : 'workspace';
}

export function useMindAiPreferences(wsId: string) {
  const [model, setModel] = useState<AIModelUI | null>(null);
  const [thinkingMode, setThinkingMode] = useState<MindAiThinkingMode>('fast');
  const [creditSource, setCreditSource] =
    useState<MindAiCreditSource>('workspace');
  const [restoredWsId, setRestoredWsId] = useState<string | null>(null);

  useEffect(() => {
    setModel(
      modelFromStorage(
        localStorage.getItem(`${MODEL_STORAGE_KEY_PREFIX}${wsId}`)
      )
    );
    setThinkingMode(
      thinkingModeFromStorage(
        localStorage.getItem(`${THINKING_STORAGE_KEY_PREFIX}${wsId}`)
      )
    );
    setCreditSource(
      creditSourceFromStorage(
        localStorage.getItem(`${CREDIT_SOURCE_STORAGE_KEY_PREFIX}${wsId}`)
      )
    );
    setRestoredWsId(wsId);
  }, [wsId]);

  useEffect(() => {
    if (restoredWsId !== wsId || !model) return;
    localStorage.setItem(
      `${MODEL_STORAGE_KEY_PREFIX}${wsId}`,
      JSON.stringify({
        label: model.label,
        provider: model.provider,
        value: model.value,
      })
    );
  }, [model, restoredWsId, wsId]);

  useEffect(() => {
    if (restoredWsId !== wsId) return;
    localStorage.setItem(`${THINKING_STORAGE_KEY_PREFIX}${wsId}`, thinkingMode);
  }, [restoredWsId, thinkingMode, wsId]);

  useEffect(() => {
    if (restoredWsId !== wsId) return;
    localStorage.setItem(
      `${CREDIT_SOURCE_STORAGE_KEY_PREFIX}${wsId}`,
      creditSource
    );
  }, [creditSource, restoredWsId, wsId]);

  return {
    creditSource,
    model: restoredWsId === wsId ? model : null,
    setCreditSource,
    setModel,
    setThinkingMode,
    thinkingMode,
  };
}
