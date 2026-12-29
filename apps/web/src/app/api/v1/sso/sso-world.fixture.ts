import { randomUUID, X509Certificate } from 'node:crypto';
import { NextRequest } from 'next/server';
import { expect, type Mock, vi } from 'vitest';
import { type BrowserState, csrfFor, unseal } from '@/lib/sso/browser-state';
import { configuration } from '@/lib/sso/config';
import { createDatabaseConfirmation } from '../../../../../../sso-signer/src/database-confirmation';
import { signingKeySecretName } from '../../../../../../sso-signer/src/input';
import { parseKeyMap } from '../../../../../../sso-signer/src/key-binding';
import { parseKeySet } from '../../../../../../sso-signer/src/key-set';
import { createSignHandler } from '../../../../../../sso-signer/src/sign-handler';
import { fixture } from '../../../../../../../packages/sso/src/__tests__/fixture';
import { createNodeSigner } from '../../../../../../../packages/sso/src/saml/node-signer';
import { GET as start } from './saml/[clientId]/sso/route';
import { POST as decision } from './transactions/[transactionId]/decision/route';

export const clientId = '00000000-0000-4000-8000-000000000001';
export const wsId = '00000000-0000-4000-8000-000000000002';
export const keyId = '00000000-0000-4000-8000-000000000003';
export const actorId = '00000000-0000-4000-8000-000000000004';
export const origin = 'https://idp.example.test/';
export const base = `${origin}api/v1/sso/saml/${clientId}`;
export const context = { params: Promise.resolve({ clientId }) };
export const subject = 'ab'.repeat(32);
export interface Browser {
  handle: string;
  state: BrowserState;
  cookie: string;
}
/** The fingerprint as an operator lists it, computed apart from the source. */
export const fingerprint = (certificate: string) =>
  new X509Certificate(certificate).fingerprint256
    .replaceAll(':', '')
    .toLowerCase();
/** Sets which certificates the deployment lists, one client by default. */
export const listCertificates = (certificates: string[], client = clientId) =>
  vi.stubEnv(
    'SSO_SAML_TRUSTED_CERTIFICATES',
    JSON.stringify({ [client]: certificates.map(fingerprint) })
  );
type Mocks = Record<
  | 'rpc'
  | 'getUser'
  | 'getClaims'
  | 'getUserById'
  | 'updateUserById'
  | 'limiter'
  | 'cloudflare',
  Mock
>;

/**
 * The issuance database and Auth as in-memory state, and the real signer
 * handler behind the service binding. Only the network, the Durable Objects
 * and Postgres are replaced.
 */
export async function ssoWorld(mocks: Mocks) {
  const f = fixture();
  const requestKey = Buffer.from(
    crypto.getRandomValues(new Uint8Array(32))
  ).toString('base64url');
  const pair = (await crypto.subtle.generateKey({ name: 'Ed25519' }, true, [
    'sign',
    'verify',
  ])) as CryptoKeyPair;
  const permitKey = Buffer.from(
    await crypto.subtle.exportKey('pkcs8', pair.privateKey)
  ).toString('base64url');
  const permitPublicKey = Buffer.from(
    await crypto.subtle.exportKey('raw', pair.publicKey)
  ).toString('base64url');

  const row = () => ({
    client: {
      id: clientId,
      ws_id: wsId,
      display_name: 'Claude fixture',
      enabled: true,
      policy_revision: 1,
      approved_email_domains: ['example.test'],
    },
    saml: {
      entity_id: f.profile.entityId as string,
      acs_urls: [f.profile.acsUrl as string],
      name_id_format: f.profile.nameIdFormat as string,
      request_signing_mode: 'unsigned',
      sp_certificate: null as string | null,
    },
    key: {
      id: keyId,
      kid: 'pilot',
      revision: 1,
      public_certificate: f.certificate,
      status: 'active',
    },
  });
  const initial = () => ({
    member: true,
    assigned: true,
    /** Undefined is a database without the approved-address check. */
    emailApproved: true as boolean | undefined,
    consumed: false,
    failRpc: '',
    events: [] as string[],
    /** The last answer to a consent question: its session, revision and values. */
    answer: null as string | null,
    factor: 'factor' as string | null,
    starterBinding: null as string | null,
    metadataKeys: undefined as unknown[] | undefined,
    mfaTime: Math.floor(Date.now() / 1000),
    snapshot: row(),
    fence: 'running' as 'running' | 'stopped',
    requestId: '',
    /** Changes what the signer reads from its own database connection. */
    confirmed: {} as Record<string, unknown>,
  });
  const answerOf = (args: Record<string, unknown>) =>
    JSON.stringify([
      args.p_client_id,
      args.p_actor_id,
      args.p_session_binding_hash,
      args.p_policy_revision,
      args.p_claims_hash,
    ]);
  const claimed = new Set<string>();
  /** Digits only: a random ID could contain what the log checks look for. */
  let correlations = 0;
  const correlationId = () =>
    `00000000-0000-4000-9000-${String(++correlations).padStart(12, '0')}`;
  const signer = createSignHandler({
    now: () => Date.now(),
    correlationId,
    config: () => ({
      environment: 'production',
      fenceFloor: 'running',
      requestKeys: parseKeySet(requestKey),
      permitKeys: parseKeySet(permitPublicKey),
      keyMap: parseKeyMap(
        JSON.stringify({
          pilot: {
            client: clientId,
            protocol: 'saml',
            certificate: f.certificate,
            entityId: world.snapshot.saml.entity_id,
            idpEntityId: `${base}/metadata`,
            acsUrls: world.snapshot.saml.acs_urls,
            emailDomains: ['example.test'],
          },
        })
      ),
      secret: (name) =>
        name === signingKeySecretName('pilot') ? f.privateKey : undefined,
    }),
    control: { fenceMode: async () => world.fence },
    budget: { reserve: async () => ({ ok: true, total: 1 }) },
    replay: {
      claim: async (tokens) => {
        const names = tokens.map(({ kind, token }) => `${kind}:${token}`);
        if (names.some((name) => claimed.has(name)))
          return { ok: false, error: 'replayed' };
        for (const name of names) claimed.add(name);
        return { ok: true };
      },
    },
    confirmation: createDatabaseConfirmation({
      query: async () => {
        const user = (await mocks.getUserById()).data.user;
        if (
          !world.consumed ||
          !world.member ||
          !world.assigned ||
          !world.emailApproved
        )
          return null;
        return {
          client_id: clientId,
          acs_url: world.snapshot.saml.acs_urls[0],
          sp_entity_id: world.snapshot.saml.entity_id,
          in_response_to: world.requestId,
          subject,
          email: user.email,
          given_name: user.user_metadata.given_name,
          family_name: user.user_metadata.family_name,
          kid: 'pilot',
          name_id_format: world.snapshot.saml.name_id_format,
          ...world.confirmed,
        };
      },
    }),
    createSigner: createNodeSigner,
  });

  function samlForm(binding: 'redirect' | 'post' = 'redirect', xml?: string) {
    const request =
      xml ??
      f
        .requestXml()
        .replace(f.idp.ssoUrl, `${base}/sso`)
        .replace(f.profile.entityId, world.snapshot.saml.entity_id)
        .replace(
          `ServiceURL="${f.profile.acsUrl}"`,
          `ServiceURL="${world.snapshot.saml.acs_urls[0]}"`
        );
    return binding === 'redirect' &&
      world.snapshot.saml.request_signing_mode === 'required'
      ? f.signedRedirect(request)
      : f.form(request, binding);
  }
  /** From here on the service provider signs its requests, and must. */
  function signRequests() {
    world.snapshot.saml.request_signing_mode = 'required';
    world.snapshot.saml.sp_certificate = f.certificate;
  }
  async function browser(): Promise<Browser> {
    const response = await start(
      new NextRequest(`${base}/sso?${samlForm()}`),
      context
    );
    expect(response.status).toBe(303);
    const cookie = response.headers.get('set-cookie')?.split(';')[0];
    if (!cookie) throw Error('missing cookie');
    const handle = new URL(
      response.headers.get('location') ?? ''
    ).searchParams.get('transaction');
    if (!handle) throw Error('missing handle');
    const value = cookie.slice(cookie.indexOf('=') + 1);
    const state = await unseal(value, handle, configuration());
    return { handle, state, cookie };
  }
  async function decide(
    input: Browser,
    choice = 'approve',
    changes: Record<string, string> = {},
    actor = { userId: actorId, sessionId: 'session' }
  ) {
    return decision(
      new NextRequest(
        `${origin}api/v1/sso/transactions/${input.handle}/decision`,
        {
          method: 'POST',
          headers: {
            cookie: input.cookie,
            origin: new URL(origin).origin,
            'content-type': 'application/x-www-form-urlencoded',
            ...changes,
          },
          body: new URLSearchParams({
            decision: choice,
            csrf: csrfFor(input.state, actor),
            locale: 'en',
          }),
        }
      ),
      { params: Promise.resolve({ transactionId: input.handle }) }
    );
  }
  /** Replaces the signed-in account as both the session and Auth see it. */
  function signIn(changes: Record<string, unknown>) {
    const user = {
      id: actorId,
      email: 'member@example.test',
      email_confirmed_at: new Date().toISOString(),
      app_metadata: {},
      user_metadata: { given_name: 'Given', family_name: 'Family' },
      ...changes,
    };
    mocks.getUser.mockResolvedValue({ data: { user }, error: null });
    mocks.getUserById.mockResolvedValue({ data: { user }, error: null });
  }
  /** The same live session before its authenticator check. */
  async function withoutMfa() {
    const { claims } = (await mocks.getClaims()).data;
    mocks.getClaims.mockResolvedValue({
      data: {
        claims: {
          ...claims,
          aal: 'aal1',
          amr: [{ method: 'password', timestamp: world.mfaTime - 1 }],
        },
      },
      error: null,
    });
  }
  function reset() {
    Object.assign(world, initial());
    vi.stubEnv('SSO_SAML_ENABLED', 'true');
    vi.stubEnv('SSO_SAML_ORIGIN', origin);
    vi.stubEnv('SSO_SAML_TRANSACTION_SECRET', 'a'.repeat(43));
    listCertificates([f.certificate]);
    vi.stubEnv('SSO_SIGNER_REQUEST_KEY', requestKey);
    vi.stubEnv('SSO_SIGNER_PERMIT_KEY', permitKey);
    signIn({});
    mocks.cloudflare.mockReturnValue({
      env: { SSO_SIGNER: { fetch: signer } },
    });
    mocks.updateUserById.mockImplementation(async (_id, { user_metadata }) => {
      const user = (await mocks.getUserById()).data.user;
      signIn({
        ...user,
        user_metadata: { ...user.user_metadata, ...user_metadata },
      });
      return { data: { user }, error: null };
    });
    mocks.getClaims.mockImplementation(async () => ({
      data: {
        claims: {
          sub: actorId,
          aal: 'aal2',
          session_id: 'session',
          amr: [
            { method: 'password', timestamp: world.mfaTime - 1 },
            { method: 'totp', timestamp: world.mfaTime },
          ],
        },
      },
      error: null,
    }));
    mocks.limiter.mockResolvedValue({ allowed: true });
    mocks.rpc.mockImplementation(async (name, args) => {
      if (name === world.failRpc)
        return { error: { code: 'unavailable' }, data: null };
      if (name === 'sso_issuance_snapshot')
        return {
          data: {
            ...world.snapshot,
            member: world.member,
            assigned: world.assigned,
            ...(world.emailApproved === undefined
              ? {}
              : { email_approved: world.emailApproved }),
          },
          error: null,
        };
      if (name === 'sso_metadata_certificates')
        return {
          data: world.metadataKeys ?? [world.snapshot.key],
          error: null,
        };
      if (name === 'account_mfa_verified_factor')
        return { data: world.factor, error: null };
      if (name === 'sso_create_transaction') {
        world.starterBinding = args.p_starter_binding_hash ?? null;
        world.requestId = args.p_request_id;
        return { data: { id: randomUUID() }, error: null };
      }
      if (name === 'sso_bind_transaction') {
        if (world.consumed) return { error: {}, data: null };
        if (
          world.starterBinding &&
          world.starterBinding !== args.p_session_binding_hash
        ) {
          world.consumed = true;
          world.events.push('failed');
          return { data: false, error: null };
        }
        world.starterBinding = args.p_session_binding_hash;
        return { data: true, error: null };
      }
      if (name === 'sso_consent_remembered')
        return { data: world.answer === answerOf(args), error: null };
      if (name === 'sso_record_consent') {
        if (world.consumed) return { error: {}, data: null };
        if (args.p_remembered && world.answer !== answerOf(args))
          return {
            error: { code: '42501', message: 'sso_consent_required' },
            data: null,
          };
        world.events.push(
          args.p_remembered
            ? 'remembered'
            : args.p_approved
              ? 'approved'
              : 'denied'
        );
        if (!args.p_remembered)
          world.answer = args.p_approved ? answerOf(args) : null;
        if (!args.p_approved) world.consumed = true;
      }
      if (name === 'sso_consume_transaction') {
        if (world.consumed) return { error: {}, data: null };
        world.consumed = true;
        return { data: { subject }, error: null };
      }
      if (name === 'sso_reject_transaction' || name === 'sso_append_audit') {
        world.consumed = true;
        world.events.push('failed');
      }
      if (name === 'sso_finalize_issuance') world.events.push('signed');
      return { data: randomUUID(), error: null };
    });
  }
  const world = {
    ...initial(),
    f,
    row,
    signer,
    samlForm,
    signRequests,
    browser,
    decide,
    signIn,
    withoutMfa,
    reset,
  };
  return world;
}
export type SsoWorld = Awaited<ReturnType<typeof ssoWorld>>;

/** The posted SAML response inside the self-submitting page. */
export function postedResponse(html: string) {
  const encoded = html.match(/name="SAMLResponse" value="([^"]+)"/)?.[1];
  if (!encoded) throw Error('no response');
  return Buffer.from(encoded, 'base64').toString();
}
