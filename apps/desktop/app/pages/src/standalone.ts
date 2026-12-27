// Defined only by release/build.ts, for both the executable and its embedded UI.
// An environment variable or working-directory config must not select this path.
declare const LUMEN_STANDALONE: boolean;
export const standalone = typeof LUMEN_STANDALONE !== 'undefined' && LUMEN_STANDALONE;
