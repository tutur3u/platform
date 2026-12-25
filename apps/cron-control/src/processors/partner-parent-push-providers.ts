import { withinDeadline } from './deadline';
import type { ProcessorContext } from './types';

// Apple and Google deliveries for the partner parent apps. Provider responses
// are reduced to one of four outcomes; bodies, tokens and keys are never
// logged or returned.

/**
 * `dead`: the phone's token is no longer valid and is forgotten.
 * `refused`: this alert will never be accepted. `retry`: it may be later.
 */
export type Delivery = 'dead' | 'delivered' | 'refused' | 'retry';

export interface PushMessage {
  appId: string;
  title: string;
  body: string;
  collapseId: string;
  token: string;
}
export type Sender = (message: PushMessage) => Promise<Delivery>;

type Context = Pick<
  ProcessorContext,
  'deadline' | 'env' | 'fetch' | 'now' | 'signal'
>;

const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REQUEST_TIMEOUT_MS = 10_000;
/** An alert older than this is not worth interrupting anyone for. */
const EXPIRY_SECONDS = 24 * 60 * 60;
/** Named in the app too, so Android files every alert under it. */
const ANDROID_CHANNEL = 'updates';
const ENCODER = new TextEncoder();

function base64url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/gu, '-')
    .replace(/\//gu, '_')
    .replace(/=+$/u, '');
}

/** The key bytes of a PEM; a secret store may hold its newlines as `\n`. */
const pemBytes = (pem: string) =>
  Uint8Array.from(
    atob(pem.replace(/-----[^-]+-----|\\n|\s+/gu, '')),
    (character) => character.charCodeAt(0)
  );

const algorithms = {
  RS256: { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
  ES256: { name: 'ECDSA', namedCurve: 'P-256', hash: 'SHA-256' },
} as const;

async function signedJwt(
  alg: keyof typeof algorithms,
  pem: string,
  header: object,
  claims: object
) {
  const algorithm = algorithms[alg];
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemBytes(pem),
    algorithm,
    false,
    ['sign']
  );
  const encode = (value: object) =>
    base64url(ENCODER.encode(JSON.stringify(value)));
  const input = `${encode({ alg, ...header })}.${encode(claims)}`;
  const signature = await crypto.subtle.sign(
    algorithm,
    key,
    ENCODER.encode(input)
  );
  return `${input}.${base64url(new Uint8Array(signature))}`;
}

function request(context: Context, url: string, init: RequestInit) {
  const timeout = AbortSignal.timeout(
    Math.max(1, Math.min(REQUEST_TIMEOUT_MS, context.deadline - context.now()))
  );
  return withinDeadline(context, () =>
    context.fetch(url, {
      method: 'POST',
      ...init,
      redirect: 'manual',
      signal: context.signal
        ? AbortSignal.any([context.signal, timeout])
        : timeout,
    })
  );
}

/** Sends once; a network error or timeout may be tried again. */
async function deliver(
  context: Context,
  url: string,
  init: RequestInit,
  dead: number
): Promise<Delivery> {
  let response: Response;
  try {
    response = await request(context, url, init);
  } catch {
    return 'retry';
  }
  void response.body?.cancel().catch(() => undefined);
  if (response.ok) return 'delivered';
  if (response.status === dead) return 'dead';
  return response.status === 400 || response.status === 413
    ? 'refused'
    : 'retry';
}

/** One attempt per run, shared by every send of the run. */
function once<T>(make: () => Promise<T>): () => Promise<T | null> {
  let made: Promise<T | null> | undefined;
  return () => (made ??= make().catch(() => null));
}

// Apple refuses keys whose token changes more than once in 20 minutes and
// tokens older than an hour, so an isolate reuses one token per window.
const APNS_TOKEN_WINDOW_SECONDS = 40 * 60;
let apnsToken: { id: string; jwt: string } | undefined;

/** Null unless every Apple value is configured. */
export function apnsSender(context: Context): Sender | null {
  const {
    EASY_APNS_KEY: key,
    EASY_APNS_KEY_ID: keyId,
    EASY_APNS_TEAM_ID: teamId,
  } = context.env;
  if (!key || !keyId || !teamId) return null;
  const authorize = once(async () => {
    const seconds = Math.floor(context.now() / 1000);
    const iat = seconds - (seconds % APNS_TOKEN_WINDOW_SECONDS);
    const id = `${teamId}.${keyId}.${iat}`;
    if (apnsToken?.id !== id) {
      const jwt = await signedJwt(
        'ES256',
        key,
        { kid: keyId },
        { iss: teamId, iat }
      );
      apnsToken = { id, jwt };
    }
    return apnsToken.jwt;
  });
  return async (message) => {
    const jwt = await authorize();
    if (!jwt) return 'retry';
    return deliver(
      context,
      `https://api.push.apple.com/3/device/${encodeURIComponent(message.token)}`,
      {
        headers: {
          authorization: `bearer ${jwt}`,
          'apns-topic': message.appId,
          'apns-push-type': 'alert',
          'apns-priority': '10',
          'apns-expiration': String(
            Math.floor(context.now() / 1000) + EXPIRY_SECONDS
          ),
          'apns-collapse-id': message.collapseId,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          aps: {
            alert: { title: message.title, body: message.body },
            sound: 'default',
          },
        }),
      },
      410
    );
  };
}

function serviceAccount(raw: string) {
  try {
    const { client_email, private_key, project_id } = JSON.parse(raw) as Record<
      string,
      unknown
    >;
    if (
      typeof client_email === 'string' &&
      /^[a-z0-9-]+@[a-z0-9-]+\.iam\.gserviceaccount\.com$/u.test(
        client_email
      ) &&
      typeof private_key === 'string' &&
      typeof project_id === 'string' &&
      /^[a-z][a-z0-9-]{4,62}$/u.test(project_id)
    )
      return { client_email, private_key, project_id };
  } catch {
    // Reported below without the value.
  }
  console.error('Parent push Firebase service account is unreadable');
  return null;
}

/** Null unless a readable Firebase service account is configured. */
export function fcmSender(context: Context): Sender | null {
  const raw = context.env.EASY_FIREBASE_SERVICE_ACCOUNT_JSON;
  const account = raw ? serviceAccount(raw) : null;
  if (!account) return null;
  const authorize = once(async () => {
    const iat = Math.floor(context.now() / 1000);
    const assertion = await signedJwt(
      'RS256',
      account.private_key,
      { typ: 'JWT' },
      {
        iss: account.client_email,
        aud: GOOGLE_TOKEN_URL,
        scope: 'https://www.googleapis.com/auth/firebase.messaging',
        iat,
        exp: iat + 300,
      }
    );
    const response = await request(context, GOOGLE_TOKEN_URL, {
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }),
    });
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      throw new Error('provider_status');
    }
    const { access_token } = await withinDeadline(
      context,
      () => response.json() as Promise<{ access_token?: unknown }>
    );
    if (
      typeof access_token !== 'string' ||
      !/^[A-Za-z0-9._-]{1,4096}$/u.test(access_token)
    )
      throw new Error('provider_shape');
    return access_token;
  });
  return async (message) => {
    const token = await authorize();
    if (!token) return 'retry';
    return deliver(
      context,
      `https://fcm.googleapis.com/v1/projects/${account.project_id}/messages:send`,
      {
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          message: {
            token: message.token,
            notification: { title: message.title, body: message.body },
            android: {
              priority: 'HIGH',
              ttl: `${EXPIRY_SECONDS}s`,
              notification: {
                channel_id: ANDROID_CHANNEL,
                tag: message.collapseId,
              },
            },
          },
        }),
      },
      404
    );
  };
}
