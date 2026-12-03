import { z } from 'zod';
import { GEMINI_LIVE_API_VERSION } from './api-version';
import { LIVE_MODELS, PREFERRED_FLASH_LIVE_MODEL } from './model-ids';

export const dashboardRelayPath = '/live-qa';
export const dashboardRelayPreparePath = '/internal/live-qa/prepare';
export const dashboardRelaySocketPath = `/live-qa/ws/google.ai.generativelanguage.${GEMINI_LIVE_API_VERSION}.GenerativeService.BidiGenerateContent`;
export const relayProofHeader = 'x-tuturuuu-live-proof';
export const relaySetupTimeoutMs = 8_000;

const tokenPattern = /^auth_tokens\/[a-z0-9._~-]{1,512}$/iu;
const digest = z.string().regex(/^[0-9a-f]{64}$/u);
const ticket = z.string().regex(/^[a-f0-9-]{36}\.[a-f0-9-]{36}$/u);
const encoder = new TextEncoder();

export const relayPreparationSchema = z.object({
  actorId: z.string().uuid(),
  mintId: z.string().uuid(),
  model: z.enum([PREFERRED_FLASH_LIVE_MODEL, LIVE_MODELS.flash]),
  origin: z.string().max(128),
  expiresAt: z.number().int().positive(),
  proofExpiresAt: z.number().int().positive(),
  token: z.string().regex(tokenPattern),
});
export type DashboardRelayPreparation = z.infer<typeof relayPreparationSchema>;

export const relayOutcomeSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('ready'), attempt: digest, token: ticket }),
  z.object({ status: z.literal('model_denied'), attempt: digest }),
  z.object({ status: z.literal('empty_failure'), attempt: digest }),
  z.object({ status: z.literal('failed'), attempt: digest }),
]);
export type DashboardRelayOutcome = z.infer<typeof relayOutcomeSchema>;

export function asQaLoopbackOrigin(value: string) {
  try {
    const url = new URL(value);
    if (
      ['http:', 'https:'].includes(url.protocol) &&
      ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) &&
      !url.username &&
      !url.password &&
      url.pathname === '/' &&
      !url.search &&
      !url.hash
    )
      return url.origin;
  } catch {}
}

async function proofKey(secret: string) {
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

export async function signRelayProof(
  secret: string,
  kind: 'request' | 'outcome',
  body: string
) {
  const proof = await crypto.subtle.sign(
    'HMAC',
    await proofKey(secret),
    encoder.encode(`dashboard-live/${kind}/v1\n${body}`)
  );
  return btoa(String.fromCharCode(...new Uint8Array(proof)));
}

export async function verifyRelayProof(
  secret: string,
  kind: 'request' | 'outcome',
  body: string,
  proof: string | null
) {
  if (!proof || !/^[A-Za-z0-9+/]{43}=$/u.test(proof)) return false;
  return crypto.subtle.verify(
    'HMAC',
    await proofKey(secret),
    Uint8Array.from(atob(proof), (char) => char.charCodeAt(0)),
    encoder.encode(`dashboard-live/${kind}/v1\n${body}`)
  );
}

export async function relayAttemptDigest(request: DashboardRelayPreparation) {
  const bytes = await crypto.subtle.digest(
    'SHA-256',
    encoder.encode(
      JSON.stringify([
        request.actorId,
        request.mintId,
        request.model,
        request.origin,
        request.expiresAt,
        request.token,
      ])
    )
  );
  return Array.from(new Uint8Array(bytes), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('');
}
