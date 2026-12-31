import { CHANNEL } from './news/entries.ts';

/**
 * Whether Lumen's engine may do its own work while the app is open: read what is
 * new, look for connections and suggest. The person's switches decide what of it
 * runs, and all of them start off. A model on another computer waits for their
 * yes. Every other channel keeps all of it paused.
 */
export const LUMEN_WORKS: boolean = CHANNEL === 'dev';
