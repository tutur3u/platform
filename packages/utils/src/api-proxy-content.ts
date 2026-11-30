import type { NextRequest } from 'next/server';
import {
  guardApiProxyBody,
  isHandlerAdmittedBodyRequest,
} from './api-proxy-body';
import { guardRejection } from './guard-rejection';
import { validateRequestEmojiLimit } from './request-emoji-limit';

/**
 * Proxy checks that read the request body. They run only after rate and
 * offline admission. Routes whose handler admits the account before its own
 * bounded read stay unread here.
 */
export async function guardAdmittedApiProxyContent(
  req: NextRequest,
  options: { maxPayloadBytes?: number; skipContentValidation?: boolean }
) {
  if (isHandlerAdmittedBodyRequest(req)) return null;
  const payloadResponse = await guardApiProxyBody(req, options.maxPayloadBytes);
  if (payloadResponse)
    return guardRejection(req, payloadResponse, 'proxy-payload-too-large');
  if (options.skipContentValidation) return null;

  const { pathname } = req.nextUrl;
  const violation = await validateRequestEmojiLimit(req, {
    allowDescriptionYjsState:
      /\/api\/v1\/workspaces\/[^/]+\/tasks\/[^/]+\/description$/.test(pathname),
    skipValidationForFields:
      /^\/api\/v1\/workspaces\/[^/]+\/whiteboards\/[^/]+$/.test(pathname)
        ? ['snapshot']
        : undefined,
  });
  return guardRejection(req, violation ?? null, 'proxy-content-rejected');
}
