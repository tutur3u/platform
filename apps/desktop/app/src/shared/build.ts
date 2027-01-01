/**
 * What this app was built from. `scripts/desktop-canary/source.mjs` writes it. A
 * source checkout knows nothing of it, and "About" then leaves these lines out.
 * The number and the time of the build stand with its news.
 */
export type Source = {
  /** The commit of the app. */
  commit: string | null;
  /** The reviewed source commit of the shared engine. */
  engine: string | null;
  /** The format of its data: the steps that its database has taken. */
  format: number | null;
};
export const SOURCE: Source = { commit: null, engine: null, format: null };
