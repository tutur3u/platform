import { fetchPublicUrl } from '@tuturuuu/utils/public-fetch/server';

const MAX_ZALO_ATTACHMENT_BYTES = 25 * 1024 * 1024;
const MAX_ZALO_ATTACHMENT_REDIRECTS = 3;
const ZALO_ATTACHMENT_TIMEOUT_MS = 30_000;

const URL_FORBIDDEN = 'zalo_personal_media_url_forbidden';

export async function fetchZaloPersonalAttachment({
  url,
  userAgent,
}: {
  url: string;
  userAgent: string;
}): Promise<Buffer> {
  const { bytes } = await fetchPublicUrl(url, {
    validation: {
      blockPlatformHosts: true,
      resolvedIpOptions: { allowMappedPublicIpv4: true },
      errors: {
        scheme: URL_FORBIDDEN,
        credentials: URL_FORBIDDEN,
        port: URL_FORBIDDEN,
        host: URL_FORBIDDEN,
        dns: 'zalo_personal_media_network_forbidden',
      },
    },
    headers: { 'User-Agent': userAgent },
    maxBytes: MAX_ZALO_ATTACHMENT_BYTES,
    maxRedirects: MAX_ZALO_ATTACHMENT_REDIRECTS,
    timeoutMs: ZALO_ATTACHMENT_TIMEOUT_MS,
    redirectError: 'zalo_personal_media_redirect_limit',
    statusError: (status) => `zalo_personal_media_fetch_failed_${status}`,
    tooLargeMessage: 'zalo_personal_media_too_large',
  });
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}
