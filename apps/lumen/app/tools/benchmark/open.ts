import { createOpenAI } from '@ai-sdk/openai';
import { isLoopbackBaseURL } from '../../src/local-ai/catalog';
import { LmStudio } from '../../src/local-ai/lm-studio';
import { requestOptions } from '../../src/local-ai/model-settings';
import { localFetch, type LocalReply } from '../../src/llm/local-fetch';
import { parseLocalBaseURL } from '../../src/llm/local-url';
import type { Fetch } from '../../src/net/pinned-fetch';
import { type Answer, Interrupted, type Question, readAnswer } from './ask';
import { Refused } from './private-files';

export type OpenReasoning = 'off' | 'low' | 'medium' | 'high';

export interface OpenClient {
  /** Checked by `localAddress`. */
  baseURL: string;
  model: string;
  temperature: number | null;
  /** `null` leaves it to the model. */
  reasoning: OpenReasoning | null;
  /** Only tests change these. */
  send?: Fetch;
  timeoutMs?: number;
}

/** Only a server on this very computer: the results say which computer the speed belongs to. */
export function localAddress(input: string): string {
  let baseURL: string;
  try {
    baseURL = parseLocalBaseURL(input);
  } catch {
    throw new Refused('address', 'The address must be a model server on this computer, such as http://127.0.0.1:1234/v1.');
  }
  if (!isLoopbackBaseURL(baseURL)) throw new Refused('address', 'The address must be on this computer (127.0.0.1), so that the speed belongs to it.');
  return baseURL;
}

/** Asks a model on this computer one question. It costs nothing and no key is involved. */
export async function askOpen({ baseURL, model, temperature, reasoning, send, timeoutMs = 600_000 }: OpenClient, question: Question): Promise<Answer> {
  const reply: LocalReply = {};
  const reach = localFetch(baseURL, send, reply);
  let sent = 0;
  const once: Fetch = (input, init) => {
    if (sent++) return Promise.reject(new Refused('request', 'Only one request may be sent for a question.'));
    // Said in the request itself: the library leaves out what it does not know a model to support.
    const body = { ...JSON.parse(String(init?.body)) as object, ...requestOptions({ reasoning: reasoning ?? undefined, temperature: temperature ?? undefined }, 'lmstudio', true) };
    return reach(input, { ...init, body: JSON.stringify(body) });
  };
  // A stand-in key: without one, the library would send whatever OPENAI_API_KEY this computer holds.
  const local = createOpenAI({ baseURL, apiKey: 'local', fetch: once as typeof fetch }).chat(model);
  const { finish: _finish, usage: _usage, counted: _counted, error: _error, ...answer } = await readAnswer(local, question, { timeoutMs });
  if (reply.answered === false) throw new Interrupted(reply.cause ?? 'server', `The model server refused the question (${reply.cause ?? 'no reason given'}).`);
  if (answer.failed === 'cut' && reply.answered === undefined) throw new Interrupted('server', 'The model server could not be reached.');
  return answer;
}

/** What LM Studio says about a loaded model. Undefined for other servers. */
export async function loadedInLmStudio(baseURL: string, model: string, send?: Fetch): Promise<{ contextTokens?: number; fileBytes?: number } | undefined> {
  const found = (await new LmStudio(send).models(baseURL))?.find((item) => item.key === model || item.loaded.some(({ id }) => id === model));
  const loaded = found?.loaded.find(({ id }) => id === model) ?? found?.loaded[0];
  return found && loaded && { ...(loaded.context ? { contextTokens: loaded.context } : {}), ...(found.sizeBytes ? { fileBytes: found.sizeBytes } : {}) };
}
