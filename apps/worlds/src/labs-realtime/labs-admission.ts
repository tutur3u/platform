import { isRecord } from '../multiplayer/admission.ts';

export const LABS_ADMISSION_TTL_SECONDS = 30;
const LEASE_SECONDS = 15 * 60;
const encoder = new TextEncoder();

export type LabsRole = 'admin' | 'member';
export type LabsAdmission = {
  serverId: string;
  actorId: string;
  role: LabsRole;
  issuedAt: number;
  expiresAt: number;
  leaseUntil: number;
};

export function isLabsId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value)
  );
}

function isLabsRole(value: unknown): value is LabsRole {
  return value === 'admin' || value === 'member';
}

export function labsRoomName(serverId: string) {
  return `worlds:labs:v1:${serverId}`;
}

function encode(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
}

function decode(value: string) {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('Invalid encoding');
  const bytes = Uint8Array.from(
    atob(value.replaceAll('-', '+').replaceAll('_', '/')),
    (char) => char.charCodeAt(0)
  );
  if (encode(bytes) !== value) throw new Error('Invalid encoding');
  return bytes;
}

type Audience = 'join' | 'stop';

function signedBytes(audience: Audience, payload: string) {
  return encoder.encode(`tuturuuu.worlds.labs.${audience}.v1.${payload}`);
}

async function importKey(secret: string, operation: 'sign' | 'verify') {
  const raw = encoder.encode(secret);
  if (raw.length < 32 || !secret.trim()) throw new Error('Invalid Labs key');
  return crypto.subtle.importKey(
    'raw',
    raw,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    [operation]
  );
}

/** The trusted caller resolves the session, server access and actor role. The stop audience requires a separate operator key. */
export async function issueLabsAdmission(
  serverId: string,
  resolveAuthorizedActor: (
    serverId: string
  ) => Promise<{ id: string; role: LabsRole; sessionExpiresAt: number } | null>,
  secret: string,
  clock = Date.now,
  audience: Audience = 'join'
) {
  if (!isLabsId(serverId)) return null;
  const actor = await resolveAuthorizedActor(serverId);
  const issuedAt = Math.floor(clock() / 1000);
  if (
    !Number.isSafeInteger(issuedAt) ||
    issuedAt < 0 ||
    !actor ||
    !isLabsId(actor.id) ||
    !isLabsRole(actor.role) ||
    (audience === 'stop' && actor.role !== 'admin') ||
    !Number.isSafeInteger(actor.sessionExpiresAt) ||
    actor.sessionExpiresAt <= issuedAt
  )
    return null;
  const leaseUntil = Math.min(actor.sessionExpiresAt, issuedAt + LEASE_SECONDS);
  const grant: LabsAdmission = {
    serverId,
    actorId: actor.id,
    role: actor.role,
    issuedAt,
    expiresAt: Math.min(leaseUntil, issuedAt + LABS_ADMISSION_TTL_SECONDS),
    leaseUntil,
  };
  const payload = encode(encoder.encode(JSON.stringify(grant)));
  const signature = await crypto.subtle.sign(
    'HMAC',
    await importKey(secret, 'sign'),
    signedBytes(audience, payload)
  );
  return `${payload}.${encode(new Uint8Array(signature))}`;
}

export async function verifyLabsAdmission(
  token: string,
  secret: string,
  clock = Date.now,
  audience: Audience = 'join'
): Promise<LabsAdmission | null> {
  if (token.length > 1024) return null;
  const [payload, signature, extra] = token.split('.');
  if (!payload || signature?.length !== 43 || extra !== undefined) return null;
  try {
    if (
      !(await crypto.subtle.verify(
        'HMAC',
        await importKey(secret, 'verify'),
        decode(signature),
        signedBytes(audience, payload)
      ))
    )
      return null;

    const value: unknown = JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(decode(payload))
    );
    if (!isRecord(value)) return null;
    const { serverId, actorId, role, issuedAt, expiresAt, leaseUntil } = value;
    const now = Math.floor(clock() / 1000);
    if (
      !Number.isSafeInteger(now) ||
      now < 0 ||
      !isLabsId(serverId) ||
      !isLabsId(actorId) ||
      !isLabsRole(role) ||
      (audience === 'stop' && role !== 'admin') ||
      typeof issuedAt !== 'number' ||
      !Number.isSafeInteger(issuedAt) ||
      typeof expiresAt !== 'number' ||
      !Number.isSafeInteger(expiresAt) ||
      typeof leaseUntil !== 'number' ||
      !Number.isSafeInteger(leaseUntil) ||
      issuedAt > now ||
      expiresAt <= now ||
      expiresAt <= issuedAt ||
      expiresAt - issuedAt > LABS_ADMISSION_TTL_SECONDS ||
      leaseUntil < expiresAt ||
      leaseUntil - issuedAt > LEASE_SECONDS
    )
      return null;
    return { serverId, actorId, role, issuedAt, expiresAt, leaseUntil };
  } catch {
    return null;
  }
}
