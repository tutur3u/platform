import { isRecord, type JsonRecord } from '../logic/shared/json';

/**
 * Reads a token's claims without verifying it, for client routing only.
 * Null when the token cannot be read.
 */
export function decodeClaims(token: string): JsonRecord | null {
  try {
    const payload = token.split('.')[1];
    if (!payload) return null;
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/');
    const binary = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '='));
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    const claims: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return isRecord(claims) ? claims : null;
  } catch {
    return null;
  }
}
