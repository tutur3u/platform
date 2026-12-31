import type { Call, Get } from './call.ts';
import { Failed, shaped } from './engine.ts';
import { changesSwitch, type Model, webSwitch } from './values.ts';

const KB = 1_024;

/**
 * With the web on, words of a question can go to a search on the internet.
 * Chat doesn't say so and shows no searches yet, so it doesn't ask at all.
 */
export async function checkWeb(call: Call, get: Get, { place }: Model) {
  if (place !== 'cloud') return;
  const answer = await get(call, '/api/web', 8 * KB);
  if (shaped(() => webSwitch(answer)).on) throw new Failed('web_on');
}

/**
 * After an answer Lumen can ask the same model again, to look for changes to
 * records. Chat shows none of them, so the person hears of it before.
 */
export async function looksForChanges(call: Call, get: Get, { place }: Model) {
  if (place === 'device') return false;
  const answer = await get(call, '/api/chat-changes/settings', KB);
  return shaped(() => changesSwitch(answer)).on;
}
