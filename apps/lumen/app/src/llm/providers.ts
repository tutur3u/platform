import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import type { LanguageModel } from 'ai';
import type { Fetch } from '../net/pinned-fetch';

/**
 * A model object, never a plain model id: the AI SDK would send a string to
 * Vercel's AI gateway, with whatever credentials it finds in the environment.
 */
export type DirectModel = Exclude<LanguageModel, string>;

interface Connection {
  apiKey: string;
  baseURL: string;
  fetch: typeof fetch;
}

export interface LlmProvider {
  id: string;
  label: string;
  /** Name of the stored key. */
  secret: string;
  /** Fixed in code. Environment variables cannot redirect a key. */
  baseURL: string;
  defaultModel: string;
  model(connection: Connection, modelId: string): DirectModel;
}

export const LLM_PROVIDERS: LlmProvider[] = [
  {
    id: 'openai',
    label: 'OpenAI',
    secret: 'openai',
    baseURL: 'https://api.openai.com/v1',
    defaultModel: 'gpt-6-luna',
    model: (connection, id) => createOpenAI(connection)(id),
  },
  {
    id: 'anthropic',
    label: 'Anthropic',
    secret: 'anthropic',
    baseURL: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-haiku-5-5',
    model: (connection, id) => createAnthropic(connection)(id),
  },
  {
    id: 'google',
    label: 'Google Gemini',
    secret: 'google',
    baseURL: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-3.8-flash',
    model: (connection, id) => createGoogleGenerativeAI(connection)(id),
  },
  {
    id: 'tuturuuu-ai',
    label: 'Tuturuuu AI Studio',
    secret: 'tuturuuu-ai',
    baseURL: 'https://ai.tuturuuu.com/v1',
    defaultModel: 'google/gemini-3.5-flash-lite',
    // AI Studio is OpenAI-compatible at its chat completions endpoint.
    model: (connection, id) => createOpenAI(connection).chat(id),
  },
];

export function providerConnection(provider: LlmProvider, apiKey: string, fetcher: Fetch): Connection {
  return { apiKey, baseURL: provider.baseURL, fetch: fetcher as typeof fetch };
}
