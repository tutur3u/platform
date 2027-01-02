import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { DesktopSignInRequest } from './attempt';
import { type Channel, channels } from './channels';
import { DESKTOP_SIGN_IN_ORIGIN } from './config';

export const APP_KEY_TTL_SECONDS = 7_776_000;

/** The app's own key on one Mac. Its counter only ever goes up. */
const keyRecord = z.strictObject({
  publicKey: z.string().min(1).max(512),
  counter: z.number().int().nonnegative(),
});

/** The store gives back an object or its text, depending on the client. */
export function readKeyRecord(stored: unknown) {
  const value: unknown =
    typeof stored === 'string' ? JSON.parse(stored) : stored;
  return keyRecord.parse(value);
}

export const hash = (value: string) =>
  createHash('sha256').update(value).digest('base64url');

export const appKeyName = (channel: Channel, installation: string) =>
  `desktop-sign-in:v2:key:${channel}:${hash(installation)}`;

/** What the app's key signs: one purpose, one address, one request. */
export function proofHash(
  purpose: 'enroll' | 'start' | 'exchange',
  path: string,
  input: Omit<DesktopSignInRequest, 'attempt' | 'startedAt' | 'way'>,
  once: string
) {
  return hash(
    JSON.stringify([
      'desktop-sign-in:v2',
      purpose,
      DESKTOP_SIGN_IN_ORIGIN,
      'POST',
      path,
      once,
      input.channel,
      channels[input.channel].id,
      input.version,
      input.installation,
      input.challenge,
      input.state,
      input.port,
    ])
  );
}
