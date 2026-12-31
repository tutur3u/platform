import type { Call, Get } from './call.ts';
import { shaped } from './engine.ts';
import { isHere, searchIndex, serverAddress } from './values.ts';
import type { Searched } from './words.ts';

const KB = 1_024;
const MB = 1_024 * KB;

export async function addressOf(call: Call, get: Get, server: string) {
  const path = `/api/local-providers/${encodeURIComponent(server)}`;
  const answer = await get(call, path, MB);
  return shaped(() => serverAddress(answer)).baseURL;
}

/**
 * Who looks for records that fit a question. Not known counts as unsure.
 * The address is for the question over the window, never for the page.
 */
export async function searchPlace(
  call: Call,
  get: Get,
  worksAlone: () => Promise<boolean>
): Promise<Searched> {
  try {
    const answer = await get(call, '/api/embeddings/status', 64 * KB);
    const { provider } = searchIndex(answer);
    if (provider === 'off' || provider === 'builtin')
      return { place: 'device' };
    if (provider === 'google') return { place: 'cloud', who: 'Google' };
    if (provider !== 'ollama' && provider !== 'lmstudio')
      return { place: 'unknown' };
    const address = await addressOf(call, get, provider);
    if (!isHere(address)) return { place: 'network', address };
    const isSure = provider === 'ollama' || (await worksAlone());
    return { place: isSure ? 'device' : 'unsure' };
  } catch {
    call.still();
    return { place: 'unknown' };
  }
}
