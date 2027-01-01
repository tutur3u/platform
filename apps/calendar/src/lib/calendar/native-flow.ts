import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import { validate } from 'uuid';
import { z } from 'zod';
import type { CalendarOAuthProvider } from './calendar-oauth-state';
import { getGoogleCalendarOAuthConfig } from './google-oauth-config';
import { getMicrosoftOAuthConfig } from './microsoft-config';
import { packTicket, unpackTicket } from './native-ticket-bytes';

export const nativeClients = {
  stable: 'com.tuturuuu.desktop',
  nightly: 'com.tuturuuu.desktop.nightly',
  canary: 'com.tuturuuu.desktop.canary',
  dev: 'com.tuturuuu.desktop.dev',
  mobile: 'com.tuturuuu.app.mobile',
  'mobile-dev': 'com.tuturuuu.app.mobile.dev',
} as const;

export const nativeStart = z.strictObject({
  wsId: z.string().min(1).max(255),
  provider: z.enum(['google', 'microsoft']),
  accountId: z
    .string()
    .refine(validate)
    .transform((value) => value.toLowerCase())
    .optional(),
  client: z.enum([
    'stable',
    'nightly',
    'canary',
    'dev',
    'mobile',
    'mobile-dev',
  ]),
  codeChallenge: z
    .string()
    .regex(/^[A-Za-z0-9_-]{43}$/u)
    .refine(
      (value) => Buffer.from(value, 'base64url').toString('base64url') === value
    ),
});
const flowSchema = nativeStart.extend({
  userId: z.string().min(1),
  flowId: z.uuid(),
  expiresAt: z.number().int(),
  redirectUri: z.url(),
});
type Flow = z.infer<typeof flowSchema>;
const ticketSchema = flowSchema.extend({ code: z.string().min(1) });
const MAX_TICKET = 8192;
export const nativeFinish = z.strictObject({
  flowId: z.uuid(),
  ticket: z
    .string()
    .max(MAX_TICKET)
    .regex(/^(google|microsoft)\.[A-Za-z0-9_-]+$/u),
  verifier: z.string().regex(/^[A-Za-z0-9._~-]{43}$/u),
});

function secretFor(provider: CalendarOAuthProvider) {
  if (provider === 'microsoft') return getMicrosoftOAuthConfig().clientSecret;
  const google = getGoogleCalendarOAuthConfig();
  return google.ok ? google.config.clientSecret : '';
}

function key(
  provider: CalendarOAuthProvider,
  purpose: 'state' | 'ticket',
  secret: string
) {
  return createHmac('sha256', secret)
    .update(`tuturuuu.calendar.${provider}-native-${purpose}.v1`)
    .digest();
}

// A distinct envelope and MAC domain keep native state out of the web exchange.
const prefix = 'native1.';
function signature(
  provider: CalendarOAuthProvider,
  content: string,
  secret: string
) {
  return createHmac('sha256', key(provider, 'state', secret))
    .update(prefix + content)
    .digest('base64url');
}
export function createNativeFlow(
  input: Omit<Flow, 'flowId' | 'expiresAt'>,
  secret: string
) {
  const flow = flowSchema.parse({
    ...input,
    flowId: randomUUID(),
    expiresAt: Date.now() + 600_000,
  });
  const content = Buffer.from(JSON.stringify(flow)).toString('base64url');
  return {
    ...flow,
    state: prefix + content + '.' + signature(flow.provider, content, secret),
  };
}

export function hasNativeState(params: URLSearchParams) {
  return params.getAll('state').some((value) => value.startsWith(prefix));
}

export function readNativeFlow(
  provider: CalendarOAuthProvider,
  params: URLSearchParams
) {
  const states = params.getAll('state');
  const state = states[0];
  if (states.length !== 1 || !state?.startsWith(prefix) || state.length > 4096)
    return null;
  const [content, mac, extra] = state.slice(prefix.length).split('.');
  const secret = secretFor(provider);
  if (
    !secret ||
    !content ||
    !mac ||
    extra !== undefined ||
    !/^[A-Za-z0-9_-]{43}$/u.test(mac)
  )
    return null;
  if (
    !timingSafeEqual(
      Buffer.from(mac),
      Buffer.from(signature(provider, content, secret))
    )
  )
    return null;
  try {
    const flow = flowSchema.parse(
      JSON.parse(Buffer.from(content, 'base64url').toString())
    );
    return flow.provider === provider && flow.expiresAt > Date.now()
      ? flow
      : null;
  } catch {
    return null;
  }
}

export function sealTicket(flow: Flow, code: string) {
  if (!code || Buffer.byteLength(code) > MAX_TICKET) return null;
  const secret = secretFor(flow.provider);
  if (!secret) return null;
  const iv = randomBytes(12);
  const cipher = createCipheriv(
    'aes-256-gcm',
    key(flow.provider, 'ticket', secret),
    iv
  );
  cipher.setAAD(Buffer.from(flow.flowId));
  const encoded = Buffer.concat([
    iv,
    cipher.update(Buffer.from(packTicket(flow, code))),
    cipher.final(),
    cipher.getAuthTag(),
  ]).toString('base64url');
  const ticket = flow.provider + '.' + encoded;
  return ticket.length <= MAX_TICKET ? ticket : null;
}

export function openTicket({ ticket, flowId }: z.infer<typeof nativeFinish>) {
  const [provider, data] = ticket.split('.');
  if (!data || (provider !== 'google' && provider !== 'microsoft')) return null;
  const secret = secretFor(provider);
  const bytes = Buffer.from(data, 'base64url');
  if (!secret || bytes.length <= 28 || bytes.toString('base64url') !== data)
    return null;
  try {
    const cipher = createDecipheriv(
      'aes-256-gcm',
      key(provider, 'ticket', secret),
      bytes.subarray(0, 12)
    );
    cipher.setAAD(Buffer.from(flowId));
    cipher.setAuthTag(bytes.subarray(-16));
    const plaintext = Buffer.concat([
      cipher.update(bytes.subarray(12, -16)),
      cipher.final(),
    ]);
    return ticketSchema.parse({ ...unpackTicket(plaintext), flowId, provider });
  } catch {
    return null;
  }
}

export function matchesVerifier(flow: Flow, verifier: string) {
  return timingSafeEqual(
    createHash('sha256').update(verifier).digest(),
    Buffer.from(flow.codeChallenge, 'base64url')
  );
}
