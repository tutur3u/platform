import { createHmac } from 'node:crypto';
import type { IssuancePrincipal } from '@tuturuuu/sso';
import {
  createIdpMetadata,
  decideLogin,
  identitySchema,
  parseAuthnRequest,
  SsoError,
} from '@tuturuuu/sso';
import { extractIPFromRequest } from '@tuturuuu/utils/abuse-protection/edge';
import { networkSubject } from '@tuturuuu/utils/network-subject';
import { type NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { checkRateLimitRedis } from '@/lib/rate-limit';
import {
  cookieName,
  csrfFor,
  handleSchema,
  opaque,
  seal,
  unseal,
} from './browser-state';
import {
  configuration,
  enabled,
  hash,
  privateHeaders,
  type SsoConfiguration,
} from './config';
import {
  bindSession,
  browserSession,
  consentIdentity,
  principal,
} from './identity';
import { postResponse } from './post-response';
import { claimsHash, mayContinue } from './remembered-consent';
import { prepareIssuer } from './signer';
import {
  adminClient,
  requireRpc,
  rolloverCertificates,
  snapshot,
} from './store';
import { isListedClient } from './trusted-certificates';

export async function rateLimit(key: string, maxRequests: number) {
  const result = await checkRateLimitRedis(
    `sso:${hash(key)}`,
    { windowMs: 60_000, maxRequests },
    { failClosed: true }
  );
  if (!result.allowed) throw new SsoError({ code: 'unavailable' });
}
export async function guard(operation: () => Promise<Response>) {
  try {
    return await operation();
  } catch (error) {
    const code = error instanceof SsoError ? error.code : 'unavailable';
    // Protocol refusals carry a fixed code and no request content.
    if (error instanceof Error && /^SAML_[A-Z_]{1,40}$/.test(error.message))
      console.warn('[sso] refused', error.message);
    const status =
      code === 'disabled' ? 404 : code === 'unavailable' ? 503 : 403;
    return NextResponse.json(
      { error: `sso_${code}` },
      { status, headers: privateHeaders }
    );
  }
}
const network = (request: NextRequest) =>
  networkSubject(extractIPFromRequest(request.headers));
/** How many separate ceilings the starts of one client are split into. */
const START_GROUPS = 16;
/**
 * A start writes rows before anyone is known, so each client has a ceiling:
 * 16 groups of 50 a minute. The network picks the group and the secret keeps
 * callers from choosing one, so an outsider uses up only the groups their own
 * networks fall in. Named people who are signed in never share a ceiling with
 * outsiders.
 */
async function limitStart(
  request: NextRequest,
  config: SsoConfiguration,
  clientId: string,
  namedPerson: string | null
) {
  if (namedPerson)
    return rateLimit(`start-person:${clientId}:${namedPerson}`, 10);
  const digest = createHmac('sha256', config.transactionSecret)
    .update(`start-group:${clientId}:${network(request)}`)
    .digest();
  const group = digest.readUInt8(0) % START_GROUPS;
  await rateLimit(`start-client:${clientId}:${group}`, 50);
}
/**
 * The client named by the path; one network cannot probe many clients. These
 * endpoints are public, so a client the deployment does not list is refused
 * before any database read or audit row.
 */
async function requestedClient(
  config: SsoConfiguration,
  kind: 'metadata' | 'start',
  request: NextRequest,
  clientId: string
) {
  await rateLimit(`${kind}:${network(request)}`, 20);
  const id = z.uuid().safeParse(clientId);
  if (!id.success || !isListedClient(config.trustedCertificates, id.data))
    throw new SsoError({ code: 'forbidden' });
  return id.data;
}
/**
 * Public by design: certificates, URLs and the NameID format only. It answers
 * while the client is enabled and has a listed active key, whether or not the
 * signer runs or anyone is assigned, so a service provider can import it
 * before any sign-in is possible.
 */
export async function metadata(request: NextRequest, path: string) {
  return guard(async () => {
    const config = configuration();
    const clientId = await requestedClient(config, 'metadata', request, path);
    const admin = await adminClient();
    const current = await snapshot(admin, config, clientId);
    const rollover = await rolloverCertificates(admin, config, clientId, {
      kid: current.policy.kid,
      certificate: current.idp.signingCertificate,
      revision: current.policy.keyRevision,
    });
    return new Response(
      createIdpMetadata(
        {
          ...current.idp,
          ...(rollover.length ? { rolloverCertificates: rollover } : {}),
        },
        () => new Date(),
        current.profile.nameIdFormat
      ),
      {
        headers: {
          ...privateHeaders,
          'Content-Type': 'application/samlmetadata+xml',
        },
      }
    );
  });
}
async function boundedBody(request: Request, limit: number) {
  if (!request.body) throw new SsoError({ code: 'forbidden' });
  const reader = request.body.getReader();
  let size = 0;
  const chunks: Uint8Array[] = [];
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > limit) throw new SsoError({ code: 'forbidden' });
      chunks.push(chunk.value);
    }
  } finally {
    await reader.cancel();
    reader.releaseLock();
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(
    Buffer.concat(chunks)
  );
}
export async function start(request: NextRequest, path: string) {
  return guard(async () => {
    const config = configuration();
    const clientId = await requestedClient(config, 'start', request, path);
    const admin = await adminClient();
    const starter = await browserSession(request);
    const current = await snapshot(admin, config, clientId, starter?.userId);
    const named = current.policy.member && current.policy.assigned;
    await limitStart(
      request,
      config,
      clientId,
      starter && named ? starter.userId : null
    );
    if (
      request.method === 'POST' &&
      request.headers.get('content-type')?.split(';')[0] !==
        'application/x-www-form-urlencoded'
    ) {
      throw new SsoError({ code: 'forbidden' });
    }
    const parsed = parseAuthnRequest(
      request.method === 'POST'
        ? { binding: 'post', body: await boundedBody(request, 65_536) }
        : { binding: 'redirect', rawQuery: request.nextUrl.search.slice(1) },
      { idp: current.idp, profiles: [current.profile], now: () => new Date() }
    );
    const handle = opaque();
    const browserHash = hash(opaque());
    // Leave a margin below the database's five-minute maximum after network transit.
    const expiresAt = new Date(Date.now() + 290_000).toISOString();
    const result = await admin.rpc('sso_create_transaction', {
      p_ws_id: current.policy.workspaceId,
      p_client_id: clientId,
      p_policy_revision: current.policy.revision,
      p_request_id: parsed.id,
      p_handle_hash: hash(handle),
      p_browser_binding_hash: browserHash,
      p_relay_state_hash: hash(parsed.relayState ?? ''),
      p_acs_url: parsed.acsUrl,
      p_allow_create: parsed.allowCreate,
      p_expires_at: expiresAt,
      ...(starter
        ? {
            p_starter_binding_hash: hash(
              `${starter.userId}:${starter.sessionId}`
            ),
          }
        : {}),
    });
    requireRpc(result);
    if (!result.data) throw new SsoError({ code: 'unavailable' });
    const state = {
      id: result.data.id,
      handle,
      browserHash,
      csrf: opaque(),
      expiresAt,
      request: parsed,
      policy: current.policy,
    };
    const response = NextResponse.redirect(
      `${config.origin}en/sso/consent?transaction=${handle}`,
      303
    );
    for (const [name, value] of Object.entries(privateHeaders))
      response.headers.set(name, value);
    response.cookies.set(cookieName(handle), await seal(state, config), {
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 290,
    });
    return response;
  });
}
/** The sealed transaction behind a same-origin form post from consent. */
async function submittedTransaction(request: NextRequest, handle: string) {
  const config = configuration();
  handleSchema.parse(handle);
  if (
    request.headers.get('origin') !== new URL(config.origin).origin ||
    request.headers.get('content-type')?.split(';')[0] !==
      'application/x-www-form-urlencoded'
  ) {
    throw new SsoError({ code: 'forbidden' });
  }
  const state = await unseal(
    request.cookies.get(cookieName(handle))?.value,
    handle,
    config
  );
  // Per sign-in: a ceiling for the client would let one outsider's sign-in use
  // up everyone's decisions.
  await rateLimit(`transaction:${state.id}`, 20);
  return { config, state };
}
// Trimmed first, so a name of spaces is refused as empty.
const nameInput = z
  .string()
  .trim()
  .normalize('NFC')
  .pipe(identitySchema.shape.firstName);
/**
 * Stores the given and family name a named person typed on the consent page.
 * It fills in a missing name only: once both exist this refuses, and every
 * other sign-in rule must already pass.
 */
export async function supplyName(request: NextRequest, handle: string) {
  return guard(async () => {
    const { config, state } = await submittedTransaction(request, handle);
    const form = new URLSearchParams(await boundedBody(request, 4096));
    const fields = ['csrf', 'locale', 'given_name', 'family_name'];
    const givenName = nameInput.safeParse(form.get('given_name'));
    const familyName = nameInput.safeParse(form.get('family_name'));
    const locale = form.get('locale');
    if (
      [...form.keys()].length !== fields.length ||
      !fields.every((field) => form.getAll(field).length === 1) ||
      !givenName.success ||
      !familyName.success ||
      (locale !== 'en' && locale !== 'vi')
    )
      throw new SsoError({ code: 'forbidden' });
    const admin = await adminClient();
    const { actor, nameRequired } = await consentIdentity(
      request,
      admin,
      config,
      state
    );
    await rateLimit(`name:${actor.userId}`, 5);
    if (!nameRequired || form.get('csrf') !== csrfFor(state, actor))
      throw new SsoError({ code: 'forbidden' });
    // Auth merges these two keys into the person's own profile metadata.
    const saved = await admin.auth.admin.updateUserById(actor.userId, {
      user_metadata: {
        given_name: givenName.data,
        family_name: familyName.data,
      },
    });
    if (saved.error) throw new SsoError({ code: 'unavailable' });
    return backToConsent(config, locale, handle);
  });
}
/** Shows the consent page again for a sign-in that is still open. */
function backToConsent(
  config: SsoConfiguration,
  locale: 'en' | 'vi',
  handle: string
) {
  const response = NextResponse.redirect(
    `${config.origin}${locale}/sso/consent?transaction=${handle}`,
    303
  );
  for (const [name, value] of Object.entries(privateHeaders))
    response.headers.set(name, value);
  return response;
}
export async function decision(request: NextRequest, handle: string) {
  return guard(async () => {
    const { config, state } = await submittedTransaction(request, handle);
    const clientId = state.policy.clientId;
    const form = new URLSearchParams(await boundedBody(request, 512));
    // 'continue' relies on an approval given earlier in this session.
    const choice = form.get('decision') ?? '';
    const remembered = choice === 'continue';
    if (
      [...form.keys()].length !== 3 ||
      form.getAll('decision').length !== 1 ||
      form.getAll('csrf').length !== 1 ||
      form.getAll('locale').length !== 1 ||
      !['approve', 'deny', 'continue'].includes(choice) ||
      (remembered && !mayContinue(state)) ||
      !['en', 'vi'].includes(form.get('locale') ?? '')
    )
      throw new SsoError({ code: 'forbidden' });
    const admin = await adminClient();
    let actor: IssuancePrincipal | undefined;
    let consumingActor: IssuancePrincipal | undefined;
    let accountRateChecked = false;
    let sessionRejected = false;
    let mustAsk = false as boolean;
    const locale = form.get('locale') === 'vi' ? 'vi' : 'en';
    const txArgs = {
      p_ws_id: state.policy.workspaceId,
      p_client_id: clientId,
      p_transaction_id: state.id,
      p_policy_revision: state.policy.revision,
    };
    const boundArgs = (p: IssuancePrincipal) => ({
      ...txArgs,
      p_actor_id: p.userId,
      p_browser_binding_hash: state.browserHash,
      p_session_binding_hash: hash(`${p.userId}:${p.sessionId}`),
    });
    const decided = decideLogin(state, choice !== 'deny', {
      enabled,
      now: () => new Date(),
      current: async () => {
        actor = await principal(request, admin);
        if (!accountRateChecked) {
          try {
            await bindSession(admin, state, actor);
          } catch (error) {
            sessionRejected =
              error instanceof SsoError && error.code === 'session_changed';
            throw error;
          }
          await rateLimit(`decision:${clientId}:${actor.userId}`, 10);
          accountRateChecked = true;
        }
        if (form.get('csrf') !== csrfFor(state, actor))
          throw new SsoError({ code: 'forbidden' });
        return {
          ...(await snapshot(admin, config, clientId, actor.userId)),
          principal: actor,
        };
      },
      prepareIssuer: () => prepareIssuer(state.id),
      consent: async (approved, p) => {
        const r = await admin.rpc('sso_record_consent', {
          ...boundArgs(p),
          p_approved: approved,
          // Without its values an approval counts for this sign-in only.
          ...(mayContinue(state)
            ? { p_claims_hash: claimsHash(config, clientId, p) }
            : {}),
          p_remembered: remembered,
        });
        // The earlier approval does not cover this sign-in. Nothing was
        // recorded, so the page can still ask.
        mustAsk = remembered && r.error?.message === 'sso_consent_required';
        requireRpc(r);
      },
      consume: async (p) => {
        consumingActor = p;
        const r = await admin.rpc('sso_consume_transaction', boundArgs(p));
        requireRpc(r);
        if (!r.data) throw new SsoError({ code: 'unavailable' });
        return r.data.subject;
      },
      finalize: async (p) =>
        requireRpc(
          await admin.rpc('sso_finalize_issuance', {
            ...txArgs,
            p_actor_id: p.userId,
            p_key_id: state.policy.keyId,
            p_key_revision: state.policy.keyRevision,
          })
        ),
      failed: async (consumed) => {
        if (sessionRejected || mustAsk) return;
        if (consumed && consumingActor) {
          requireRpc(
            await admin.rpc('sso_append_audit', {
              ...txArgs,
              p_actor_id: consumingActor.userId,
              p_event_type: 'issuance.failed',
            })
          );
        } else {
          requireRpc(
            await admin.rpc('sso_reject_transaction', {
              ...txArgs,
              p_browser_binding_hash: state.browserHash,
              ...(actor ? { p_actor_id: actor.userId } : {}),
            })
          );
        }
      },
    });
    const result = await decided.catch((error: unknown) => {
      if (mustAsk) return null;
      throw error;
    });
    if (!result) return backToConsent(config, locale, handle);
    const response =
      result.kind === 'issued'
        ? postResponse(result.response, locale)
        : NextResponse.redirect(
            `${config.origin}${locale}/sso/consent?denied=1`,
            303
          );
    response.headers.set(
      'Set-Cookie',
      `${cookieName(handle)}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`
    );
    return response;
  });
}
