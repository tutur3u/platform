import type { LookupAddress } from 'node:dns';
import { lookup } from 'node:dns/promises';
import net from 'node:net';
import {
  isBlockedLocalHostname,
  isPrivateOrReservedIp,
  normalizeIpLiteral,
} from '@tuturuuu/utils/public-url-policy';
import { readBoundedResponseBytes } from '@tuturuuu/utils/read-bounded-response';

const MAX_ZALO_ATTACHMENT_BYTES = 25 * 1024 * 1024;
const MAX_ZALO_ATTACHMENT_REDIRECTS = 3;
const ZALO_ATTACHMENT_TIMEOUT_MS = 30_000;

async function assertSafeZaloAttachmentUrl(url: URL) {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('zalo_personal_media_url_forbidden');
  }
  if (url.username || url.password || url.port === '0') {
    throw new Error('zalo_personal_media_url_forbidden');
  }

  const host = normalizeIpLiteral(url.hostname);
  if (isBlockedLocalHostname(host) || isPrivateOrReservedIp(host)) {
    throw new Error('zalo_personal_media_url_forbidden');
  }

  const ipVersion = net.isIP(host);
  const records: LookupAddress[] = ipVersion
    ? [{ address: host, family: ipVersion }]
    : await lookup(host, { all: true, verbatim: true });

  if (
    records.length === 0 ||
    records.some((record) =>
      isPrivateOrReservedIp(record.address, {
        allowMappedPublicIpv4: true,
        failClosedOnNonIp: true,
      })
    )
  ) {
    throw new Error('zalo_personal_media_network_forbidden');
  }
}

export async function fetchZaloPersonalAttachment({
  url,
  userAgent,
}: {
  url: string;
  userAgent: string;
}): Promise<Buffer> {
  let current = new URL(url);

  for (let hop = 0; hop <= MAX_ZALO_ATTACHMENT_REDIRECTS; hop += 1) {
    await assertSafeZaloAttachmentUrl(current);

    const response = await fetch(current.toString(), {
      headers: { 'User-Agent': userAgent },
      redirect: 'manual',
      signal: AbortSignal.timeout(ZALO_ATTACHMENT_TIMEOUT_MS),
    });

    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel().catch(() => null);
      const location = response.headers.get('location');
      if (!location || hop === MAX_ZALO_ATTACHMENT_REDIRECTS) {
        throw new Error('zalo_personal_media_redirect_limit');
      }
      current = new URL(location, current);
      continue;
    }

    if (!response.ok) {
      throw new Error(`zalo_personal_media_fetch_failed_${response.status}`);
    }

    const bytes = await readBoundedResponseBytes({
      response,
      maxBytes: MAX_ZALO_ATTACHMENT_BYTES,
      tooLargeMessage: 'zalo_personal_media_too_large',
    });
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  throw new Error('zalo_personal_media_redirect_limit');
}
