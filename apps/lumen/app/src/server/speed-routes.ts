import { LumenError } from '../errors';
import type { GenerationService } from '../generate/service';
import type { UsageStore } from '../usage/service';
import type { Route } from './router';

const LOCAL = new Set(['ollama', 'lmstudio']);

/**
 * A short timed text, about nothing of the person's, with the model already in memory. The usage list
 * keeps the time and the count as it does for every request, and the speed is read from there.
 */
export function speedCheck(generation: GenerationService) {
  return async (provider: string, model: string, signal?: AbortSignal, background = false) => {
    if (!LOCAL.has(provider)) throw new LumenError('invalid_request');
    const ask = (prompt: string) => generation.workspaceText({ provider, model, operation: 'ask', background, system: 'This is a speed check. Reply in plain text.', prompt }, signal);
    // The first short reply puts the model in memory, so that time does not count.
    await ask('Reply with OK.');
    signal?.throwIfAborted();
    await ask('Describe how a kettle boils water, in about 120 words.');
  };
}

export function speedRoutes(check: ReturnType<typeof speedCheck>, usage: UsageStore): Route[] {
  return [
    { method: 'GET', path: '/api/local-ai/speeds', handle: () => usage.localSpeeds() },
    {
      method: 'POST', path: '/api/local-ai/speeds', bodyLimit: 1024,
      handle: async ({ body, signal }) => {
        if (typeof body.provider !== 'string' || typeof body.model !== 'string') throw new LumenError('invalid_request');
        await check(body.provider, body.model, signal);
        return usage.localSpeeds();
      },
    },
  ];
}
