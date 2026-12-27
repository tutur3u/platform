import { RETRIEVAL_PARAMS } from './rank';
import type { Suite } from './types';

/** The parser fixes key order. Reordering documents changes the baseline and digest. */
export async function metadata(suite: Suite) {
  const bytes = new TextEncoder().encode(JSON.stringify(suite));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const sha256 = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  return { sha256, engine: 'lumen-retrieval-v1', parameters: RETRIEVAL_PARAMS };
}
