// Lumen's engine in this version. It is the one that Canary runs, and the only
// file here that says so. Never take it from `packaging/engine.json`: that names
// an older engine than the one in the public 1.0.0.
import {
  encryptedEngine,
  engine as pinned,
} from '../desktop-canary/ci-pin.mjs';

export const engine = Object.freeze({ ...pinned });
export const encrypted = Object.freeze({ ...encryptedEngine });

/** Stops when the pin loses a field that the app or its checks need. */
export function assertPin({
  size,
  sha256,
  lumenFormat,
  name,
  commit,
} = engine) {
  if (
    !Number.isSafeInteger(size) ||
    size < 1 ||
    !/^[a-f0-9]{64}$/u.test(sha256 ?? '') ||
    !/^[1-9]\d{0,8}$/u.test(lumenFormat ?? '') ||
    !/^\d+\.\d+\.\d+$/u.test(name ?? '') ||
    !/^[a-f0-9]{40}$/u.test(commit ?? '')
  )
    throw new Error('The pin of the engine is incomplete');
}
assertPin();
