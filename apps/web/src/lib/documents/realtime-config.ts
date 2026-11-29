import 'server-only';
import { accountPrivateRpc } from '@tuturuuu/utils/account-benefits-server';
import { docsPilotDocuments } from '@tuturuuu/realtime/documents';
import { getFeatureFlag } from '@tuturuuu/utils/feature-flags/core';

export async function offerDocsRealtime(workspace: string, document: string) {
  return (
    !!docsRealtimeConfig() &&
    docsPilotDocuments(process.env.DOCS_REALTIME_DOCUMENT_IDS).has(document) &&
    (await getFeatureFlag(workspace, 'ENABLE_DOCS_REALTIME')) &&
    (await accountPrivateRpc<boolean>('docs_realtime_available', {
      p_document: document,
    }).catch(() => false))
  );
}

export function docsRealtimeConfig() {
  const rawUrl = process.env.DOCS_REALTIME_WORKER_URL;
  const serviceSecret = process.env.DOCS_REALTIME_SERVICE_SECRET?.trim();
  const ticketSecret = process.env.DOCS_REALTIME_TICKET_SECRET?.trim();
  const expiresAt = Date.parse(process.env.DOCS_REALTIME_LEASE_END ?? '');
  const now = Date.now();
  if (
    !rawUrl ||
    !serviceSecret ||
    !ticketSecret ||
    serviceSecret === ticketSecret ||
    !Number.isFinite(expiresAt) ||
    expiresAt <= now ||
    expiresAt > now + 86_400_000
  )
    return null;
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  if (
    url.protocol !== 'https:' &&
    (url.protocol !== 'http:' ||
      !['127.0.0.1', 'localhost'].includes(url.hostname))
  )
    return null;
  if (url.username || url.password || url.search || url.hash) return null;
  return { url, ticketSecret, serviceSecret, expiresAt };
}
