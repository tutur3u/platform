import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

export const MEET_QA_OPERATOR_VERIFY_PATH = '/api/v1/realtime/meet/qa-operator';
export const MEET_QA_CLI_TOKEN_MAX_BYTES = 4096;
const SERVICE_TICKET_TTL_SECONDS = 30;
const SERVICE_TICKET_CLOCK_SKEW_SECONDS = 5;
const SERVICE_TICKET_DOMAIN = 'tuturuuu.meet.qa-operator.verify.v1';
const SERVICE_TICKET_PATTERN =
  /^Bearer (\d{10})\.([0-9a-f]{64})\.([0-9a-f]{64})$/u;
const CLI_TOKEN_PATTERN =
  /^ttr_app_[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/u;

export const meetQaOperatorIdentity = z.strictObject({
  userId: z.uuid(),
  email: z.email(),
  isStaff: z.boolean(),
  qaOperator: z.boolean(),
  scopes: z.array(z.string()).nonempty(),
});

export function isMeetQaCliToken(token: string) {
  return (
    token.length <= MEET_QA_CLI_TOKEN_MAX_BYTES && CLI_TOKEN_PATTERN.test(token)
  );
}

export function readMeetQaBearer(headers: Headers) {
  return /^Bearer\s+(\S+)$/iu.exec(
    headers.get('authorization')?.trim() ?? ''
  )?.[1];
}

export function isMeetQaCliRequest(
  pathname: string,
  method: string,
  headers: Headers
) {
  return (
    (method === 'POST' || method === 'DELETE') &&
    /^\/api\/meet-call\/[^/]+\/guest\/qa-session$/u.test(pathname) &&
    readMeetQaBearer(headers)?.startsWith('ttr_app_') === true
  );
}

export function meetQaCliDigest(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

function signServiceTicket(secret: string, exp: string, digest: string) {
  const purposeKey = createHmac('sha256', secret)
    .update(SERVICE_TICKET_DOMAIN)
    .digest();
  return createHmac('sha256', purposeKey).update(`${exp}.${digest}`).digest();
}

/** Bind authorization to one token body and the QA verifier purpose. */
export function createMeetQaServiceAuthorization(
  token: string,
  secret: string,
  now: number
) {
  if (!secret.trim())
    throw new Error('Meet QA service authorization requires a secret');
  const exp = String(Math.floor(now / 1000) + SERVICE_TICKET_TTL_SECONDS);
  const digest = meetQaCliDigest(token);
  const signature = signServiceTicket(secret, exp, digest);
  return `Bearer ${exp}.${digest}.${signature.toString('hex')}`;
}

export function verifyMeetQaServiceAuthorization(
  authorization: string | null,
  secret: string,
  now: number
) {
  if (!secret.trim()) return null;
  const match = authorization?.match(SERVICE_TICKET_PATTERN);
  if (!match) return null;
  const [, exp, digest, signature] = match;
  if (!exp || !digest || !signature) return null;
  const nowSeconds = Math.floor(now / 1000);
  const expiresAt = Number(exp);
  if (
    expiresAt <= nowSeconds ||
    expiresAt >
      nowSeconds +
        SERVICE_TICKET_TTL_SECONDS +
        SERVICE_TICKET_CLOCK_SKEW_SECONDS
  )
    return null;
  return timingSafeEqual(
    signServiceTicket(secret, exp, digest),
    Buffer.from(signature, 'hex')
  )
    ? digest
    : null;
}
