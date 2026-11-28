import 'server-only';

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export const wikiSpaceRefPattern =
  /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const tokenPattern = /^[A-Za-z0-9_-]{62}$/;
const grantPattern = /^[A-Za-z0-9_-]{43}$/;

export function createWikiShareToken(spaceId: string) {
  const id = Buffer.from(spaceId.replaceAll('-', ''), 'hex');
  return Buffer.concat([id, randomBytes(30)]).toString('base64url');
}

export function wikiShareTokenSpaceRef(token: string) {
  if (!tokenPattern.test(token)) return null;
  const decoded = Buffer.from(token, 'base64url');
  if (decoded.toString('base64url') !== token) return null;
  const id = decoded.subarray(0, 16).toString('hex');
  return [
    id.slice(0, 8),
    id.slice(8, 12),
    id.slice(12, 16),
    id.slice(16, 20),
    id.slice(20),
  ].join('-');
}

function digest(context: string, value: string) {
  return createHash('sha256')
    .update(context)
    .update('\0')
    .update(value)
    .digest();
}

export function wikiShareTokenMatches(stored: string | null, token: string) {
  const matches = timingSafeEqual(
    digest('wiki-share-token', stored ?? ''),
    digest('wiki-share-token', token)
  );
  return stored !== null && matches;
}

export function wikiReaderGrant(token: string) {
  return digest('wiki-reader-grant', token).toString('base64url');
}

export function wikiReaderGrantMatches(stored: string | null, grant: string) {
  if (!grantPattern.test(grant)) return false;
  const matches = timingSafeEqual(
    Buffer.from(wikiReaderGrant(stored ?? '')),
    Buffer.from(grant)
  );
  return stored !== null && matches;
}
