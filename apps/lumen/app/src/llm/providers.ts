import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import type { JSONValue, LanguageModel } from 'ai';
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
  /** Goes into every request. The library has no word for Google's, and would leave OpenAI's to its default. */
  always?: Record<string, JSONValue>;
  model(connection: Connection, modelId: string): DirectModel;
}

export const LLM_PROVIDERS: LlmProvider[] = [
  {
    id: 'openai',
    label: 'OpenAI',
    secret: 'openai',
    baseURL: 'https://api.openai.com/v1',
    defaultModel: 'gpt-6-luna',
    // Otherwise every reply is saved there for at least 30 days. Lumen sends a chat again itself and never asks for a saved one.
    always: { store: false },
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
    // Otherwise a project from 26 October 2026 or later saves every request and reply for up to 55 days.
    always: { store: false },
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

/** `more` is what only this one request says beside the settings the library knows. */
export function providerConnection(provider: LlmProvider, apiKey: string, fetcher: Fetch, more?: Record<string, JSONValue>): Connection {
  const fields = { ...more, ...provider.always };
  const send: Fetch = Object.keys(fields).length
    ? async (input, init) => fetcher(input, { ...init, body: JSON.stringify({ ...JSON.parse(String(init?.body)), ...fields }) })
    : fetcher;
  return { apiKey, baseURL: provider.baseURL, fetch: send as typeof fetch };
}
