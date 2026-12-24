import type { Session } from './engine.ts';
import { LOOK_COLOURS } from './look-colours.ts';

/**
 * Lumen's own names for the design of Tuturuuu, in light or dark as the system
 * says. Text size, language and everything else stay as the person chose them.
 */
export const LOOK: Readonly<Record<string, string>> = {
  'lumen.design': 'sorbet',
  'lumen.sorbetPreset': 'sorbet',
  'lumen.look': 'soft',
  'lumen.theme': 'system',
};

const ANSWER_LIMIT_MS = 1_500;

/**
 * Lumen's page reads its settings from the engine before it draws. The engine
 * is always our own, on this app's own folder: `startEngine` has checked it.
 * Without an answer Lumen opens as it did before.
 */
export async function takeLook({ origin, secret }: Session): Promise<boolean> {
  const signal = AbortSignal.timeout(ANSWER_LIMIT_MS);
  const ask = async (change?: Record<string, string>) => {
    const answer = await fetch(`${origin}/api/preferences`, {
      method: change ? 'PATCH' : 'GET',
      headers: {
        'x-lumen-token': secret,
        ...(change && { 'content-type': 'application/json' }),
      },
      body: change ? JSON.stringify(change) : null,
      redirect: 'error',
      signal,
    });
    if (!answer.ok) throw new Error('The engine did not take the look');
    return answer;
  };
  try {
    const saved = (await (await ask()).json()) as Record<string, unknown>;
    // Lumen notes each change, so it hears only of what is different.
    const missing = Object.entries(LOOK).filter(
      ([name, value]) => saved[name] !== value
    );
    if (missing.length) await ask(Object.fromEntries(missing));
    return true;
  } catch {
    return false;
  }
}

const ROOT = ":root[data-ui='sorbet']";
const HEADER = `${ROOT} nav.sidebar [data-sidebar-header]`;

/** What Lumen's page gets on top of its own copy of the design. */
export const LOOK_STYLE = [
  LOOK_COLOURS,
  // Tuturuuu decides on both, so nobody chooses them here. Text size stays.
  `${ROOT} .settings-section:has(.look-grid), ${ROOT} .look-display > :first-child:not(:last-child) { display: none !important; }`,
  // The app's bar beside it already shows Lumen's sign. The name stays.
  `${HEADER} [data-side='mark'] { visibility: hidden; }`,
  `${HEADER}:has([data-sidebar-label]) { grid-template-columns: 0 minmax(0, 1fr) auto; }`,
  // A narrow window has its own header, with the same sign.
  `${ROOT} [data-shell-page] > header > button + :is(svg, img) { display: none; }`,
].join('\n');
