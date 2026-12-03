import {
  type AnalyticsEngineWriter,
  readCountry,
} from '@tuturuuu/utils/app-switch-rum';
import { requestWithAsciiHeaders } from '@tuturuuu/utils/worker-ascii-headers';
import {
  createAppSwitchWriteBudget,
  handleAppSwitchBeacon,
} from '@tuturuuu/utils/app-switch-rum-ingest';
import {
  applyOneOriginNoindex,
  decideOneOriginRequest,
} from '@tuturuuu/utils/one-origin-routing';
import { enforceStagingCookiePolicy } from '@tuturuuu/utils/staging-cookie-policy';
import { meetRequestBase } from '../src/runtime/app-base';
import { verifyLiveSession } from '../src/features/live-assistant/token';
import { configureMeetAbuseGuard } from '../src/runtime/abuse-guard';
import { handleMeetRequest } from '../src/runtime/handler';
import { meetOneOriginConfig } from './one-origin';
import { applyMeetDocumentHeaders } from './security-profile';
import { routeRoomVoiceMedia } from './room-voice-media';

/** Per-isolate app-switch metrics write budget (see app-switch-rum). */
const appSwitchWriteBudget = createAppSwitchWriteBudget();

export {
  MeetLiveDurableObject,
  MeetRoomVoiceDurableObject,
} from './live/session';
export { MeetingAIProvider } from './provider';
export default {
  async fetch(raw: Request, env: CloudflareEnv, ctx: ExecutionContext) {
    const incoming = requestWithAsciiHeaders(raw);
    const config = meetOneOriginConfig(env);
    const stagingOrigin =
      /^https:\/\/tuturuuu-meet-wave1-staging\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.workers\.dev$/u.test(
        config.subdomainOrigin
      )
        ? config.subdomainOrigin
        : undefined;
    const decision = decideOneOriginRequest(incoming, config);
    if (decision.action !== 'serve')
      return enforceStagingCookiePolicy(
        incoming,
        decision.response,
        stagingOrigin
      );
    configureMeetAbuseGuard(env);
    const response = applyMeetDocumentHeaders(
      incoming,
      await serveMeet(decision.request, env, ctx),
      env
    );
    return enforceStagingCookiePolicy(
      incoming,
      decision.noindex ? applyOneOriginNoindex(response) : response,
      stagingOrigin
    );
  },
};

async function serveMeet(
  request: Request,
  env: CloudflareEnv,
  ctx: ExecutionContext
) {
  const url = new URL(request.url);
  const path = meetRequestBase(url).strip(url.pathname);
  const media =
    path === null ? undefined : await routeRoomVoiceMedia(request, env, path);
  if (media) return media;
  if (path === '/_rum')
    return handleAppSwitchBeacon(
      request,
      (env as { APP_SWITCH_RUM?: AnalyticsEngineWriter }).APP_SWITCH_RUM,
      {
        ingest: (env as { APP_SWITCH_RUM_INGEST?: unknown })
          .APP_SWITCH_RUM_INGEST,
        budget: appSwitchWriteBudget,
        // No durable admission is bound yet, so ingest cannot write. The
        // admission and the dataset binding ship together, after review.
        admission: undefined,
        country: readCountry(request),
      }
    );
  if (path === '/.well-known/meeting-runtime')
    return Response.json(
      { version: 1 },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  if (path === '/live-connect') {
    if (
      request.method !== 'GET' ||
      request.headers.get('Origin') !== url.origin ||
      request.headers.get('Upgrade')?.toLowerCase() !== 'websocket'
    )
      return new Response('Forbidden', { status: 403 });
    const protocols =
      request.headers
        .get('Sec-WebSocket-Protocol')
        ?.split(',')
        .map((v) => v.trim()) ?? [];
    if (!protocols.includes('meet-live'))
      return new Response('Invalid protocol', { status: 400 });
    const token =
      protocols.find((value) => value.startsWith('auth.'))?.slice(5) ?? '';
    const claims = verifyLiveSession(token, env.MEET_REALTIME_TOKEN_SECRET);
    if (!claims) return new Response('Unauthorized', { status: 401 });
    return env.MEET_LIVE.get(env.MEET_LIVE.idFromName(claims.sessionId)).fetch(
      request.url,
      {
        method: 'GET',
        headers: Object.fromEntries(request.headers),
      }
    );
  }
  return handleMeetRequest(request, env, ctx);
}
