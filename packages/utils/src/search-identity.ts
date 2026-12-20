import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';

// Match the router's JSON representation of validated search on both sides
// of hydration. Keep raw query values out of match IDs. The digest is an
// equality label only and can still identify predictable inputs.
export function searchIdentity(search: Record<string, unknown>): string {
  return bytesToHex(sha256(utf8ToBytes(JSON.stringify(search))));
}
