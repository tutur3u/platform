import { z } from 'zod';

/** Upskii QA endpoints, receipts and browser-session issuance. */
export const app = 'https://app.upskii.com';
export const provisioner = 'https://admin.upskii.com/api/admin/qa/users';
export const passwordEndpoint = 'https://upskii.com/api/auth/password';
export const sessionEndpoint =
  app + '/api/auth/get-session?disableCookieCache=true&disableRefresh=true';

export const provisionerReceipt = z.object({ receiptId: z.uuid() });

export const issuedIdentity = z.object({
  outcome: z.literal('created'),
  isTest: z.literal(true),
  createdByRequestId: z.uuid(),
  userId: z.uuid(),
  user: z.object({
    userId: z.uuid(),
    email: z.email(),
    role: z.enum(['teacher', 'student']),
    runLabel: z.string(),
    expiresAt: z.iso.datetime(),
    password: z.string().min(1),
  }),
});
const sessionIdentity = z.object({
  user: z.object({ id: z.uuid(), email: z.email() }),
});

export interface UpskiiQaDeps {
  fetch: typeof fetch;
  readBearer: () => Promise<string | null>;
  write: (text: string) => void;
  now: () => number;
  /** Per-host salt for the operator fingerprint; defaults to the QA home. */
  operatorSalt?: () => Promise<string>;
}

export async function request(
  fetcher: typeof fetch,
  url: string,
  init: RequestInit
) {
  return fetcher(url, {
    ...init,
    redirect: 'manual',
    signal: AbortSignal.timeout(15_000),
  });
}

export async function browserState(
  deps: UpskiiQaDeps,
  user: z.infer<typeof issuedIdentity>['user']
) {
  const expiry = Math.floor(Date.parse(user.expiresAt) / 1000);
  if (!Number.isFinite(expiry) || expiry <= Math.floor(deps.now() / 1000)) {
    throw new Error('Upskii QA session requires an unexpired account.');
  }

  const response = await request(deps.fetch, passwordEndpoint, {
    method: 'POST',
    headers: { origin: app, 'sec-fetch-site': 'same-site' },
    body: new URLSearchParams({
      email: user.email,
      password: user.password,
      intent: user.role,
      returnTo: app + '/',
    }),
  });
  await response.body?.cancel();
  if (response.status !== 303) throw new Error('Upskii QA sign-in refused.');

  const cookies = response.headers.getSetCookie().flatMap((header) => {
    const [pair = '', ...attrs] = header.split(';').map((part) => part.trim());
    const match =
      /^(?<name>(?:__Secure-)?upskii\.session_token)=(?<value>[^\s;,]+)$/u.exec(
        pair
      );
    if (!match?.groups) return [];
    const options = attrs.map((attr) => attr.toLowerCase());
    const domain = options.find((attr) => attr.startsWith('domain='));
    const path = options.find((attr) => attr.startsWith('path='));
    if (
      !options.includes('secure') ||
      !options.includes('httponly') ||
      (domain !== 'domain=.upskii.com' && domain !== 'domain=upskii.com') ||
      path !== 'path=/'
    )
      return [];
    const now = Math.floor(deps.now() / 1000);
    const maxAge = options.find((attr) => attr.startsWith('max-age='));
    const expires = options.find((attr) => attr.startsWith('expires='));
    const cookieExpiry = maxAge
      ? now + Number(maxAge.slice('max-age='.length))
      : expires
        ? Math.floor(Date.parse(expires.slice('expires='.length)) / 1000)
        : expiry;
    if (!Number.isFinite(cookieExpiry) || Math.min(expiry, cookieExpiry) <= now)
      return [];
    const sameSite = options.includes('samesite=strict')
      ? 'Strict'
      : options.includes('samesite=none')
        ? 'None'
        : 'Lax';
    return [
      {
        name: match.groups.name,
        value: match.groups.value,
        domain: '.upskii.com',
        path: '/',
        expires: Math.min(expiry, cookieExpiry),
        secure: true,
        httpOnly: true,
        sameSite,
      },
    ];
  });
  const [cookie] = cookies;
  if (cookies.length !== 1 || !cookie)
    throw new Error('Upskii QA session cookie was not issued.');

  const readback = await request(deps.fetch, sessionEndpoint, {
    headers: {
      cookie: cookie.name + '=' + cookie.value,
      accept: 'application/json',
    },
    cache: 'no-store',
  });
  if (readback.status !== 200) {
    await readback.body?.cancel();
    throw new Error('Upskii QA session verification failed.');
  }
  const parsed = sessionIdentity.safeParse(await readback.json());
  if (
    !parsed.success ||
    parsed.data.user.id !== user.userId ||
    parsed.data.user.email !== user.email
  ) {
    throw new Error('Upskii QA session identity mismatch.');
  }
  return { cookies, origins: [] };
}

export async function requireQaBearer(deps: UpskiiQaDeps) {
  const bearer = await deps.readBearer();
  if (!bearer || !/^[!-~]+$/u.test(bearer)) {
    throw new Error(
      'Upskii QA requires a production QA provisioner credential. Configure the default prod profile with ttr external upskii auth login --mode qa --env prod --token-stdin --yes, or use TTR_UPSKII_QA_TOKEN_PROD.'
    );
  }
  return bearer;
}
