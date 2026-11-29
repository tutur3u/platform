import 'server-only';

import { createHash } from 'node:crypto';
import type { LookupAddress } from 'node:dns';
import { lookup } from 'node:dns/promises';
import net from 'node:net';
import type { Message as SdkMessage, SentMessage } from '@tuturuuu/ai/chat-sdk';
import { uploadWorkspaceStorageFileDirect } from '@tuturuuu/storage-core/workspace-storage-provider';
import {
  isBlockedLocalHostname,
  isPrivateOrReservedIp,
  normalizeIpLiteral,
} from '@tuturuuu/utils/public-url-policy';
import { readBoundedResponseBytes } from '@tuturuuu/utils/read-bounded-response';
import { Agent, fetch as undiciFetch } from 'undici';

const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;
const MAX_ATTACHMENTS_PER_MESSAGE = 10;
const MAX_ATTACHMENT_REDIRECTS = 3;
const ATTACHMENT_FETCH_TIMEOUT_MS = 30_000;

export interface MirroredExternalAttachment {
  contentType: string | null;
  filename: string;
  fullPath: string | null;
  id: string;
  sizeBytes: number | null;
  storagePath: string;
}

export async function mirrorExternalMessageAttachments({
  adapter,
  channelId,
  externalMessageId,
  externalThreadId,
  message,
  wsId,
}: {
  adapter: string;
  channelId: string;
  externalMessageId: string;
  externalThreadId: string;
  message: SdkMessage | SentMessage;
  wsId: string;
}) {
  const mirrored: MirroredExternalAttachment[] = [];

  for (const [index, attachment] of (message.attachments ?? [])
    .slice(0, MAX_ATTACHMENTS_PER_MESSAGE)
    .entries()) {
    if (attachment.size && attachment.size > MAX_ATTACHMENT_BYTES) continue;

    try {
      const bytes = await readAttachmentBytes(attachment);
      if (!bytes || bytes.byteLength > MAX_ATTACHMENT_BYTES) continue;

      const filename = normalizeFilename(
        attachment.name || `${adapter}-${attachment.type}-${index + 1}`
      );
      const storagePath = buildStoragePath({
        adapter,
        channelId,
        externalMessageId,
        externalThreadId,
        filename,
        index,
      });
      const contentType = normalizeContentType(attachment.mimeType);
      const uploaded = await uploadWorkspaceStorageFileDirect(
        wsId,
        storagePath,
        bytes,
        {
          contentType: contentType ?? undefined,
          upsert: true,
        }
      );

      mirrored.push({
        contentType,
        filename,
        fullPath: uploaded.fullPath,
        id: deterministicAttachmentId(
          externalThreadId,
          externalMessageId,
          index
        ),
        sizeBytes: bytes.byteLength,
        storagePath: uploaded.path,
      });
    } catch (error) {
      console.warn('External chat attachment mirror skipped', {
        adapter,
        channelId,
        error: error instanceof Error ? error.message : String(error),
        index,
      });
    }
  }

  return mirrored;
}

export async function readAttachmentBytes(
  attachment: (SdkMessage | SentMessage)['attachments'][number]
) {
  if (attachment.data instanceof Buffer) {
    if (attachment.data.byteLength > MAX_ATTACHMENT_BYTES) return null;
    return new Uint8Array(attachment.data);
  }
  if (attachment.data instanceof Blob) {
    if (attachment.data.size > MAX_ATTACHMENT_BYTES) return null;
    return new Uint8Array(await attachment.data.arrayBuffer());
  }
  if (attachment.fetchData) {
    const data = await attachment.fetchData();
    if (data.byteLength > MAX_ATTACHMENT_BYTES) return null;
    return new Uint8Array(data);
  }
  if (!attachment.url) return null;

  return fetchSafeExternalAttachmentBytes(attachment.url);
}

async function resolveSafeAttachmentAddress(url: URL): Promise<LookupAddress> {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('external_attachment_url_forbidden');
  }
  if (url.username || url.password || url.port === '0') {
    throw new Error('external_attachment_url_forbidden');
  }

  const host = normalizeIpLiteral(url.hostname);
  if (isBlockedLocalHostname(host) || isPrivateOrReservedIp(host)) {
    throw new Error('external_attachment_url_forbidden');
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
    throw new Error('external_attachment_network_forbidden');
  }

  return records[0] as LookupAddress;
}

function createPinnedAttachmentDispatcher(record: LookupAddress) {
  return new Agent({
    connect: {
      lookup: ((
        _hostname: string,
        options: { all?: boolean } | number | undefined,
        callback: (
          error: NodeJS.ErrnoException | null,
          address: string | LookupAddress[],
          family?: number
        ) => void
      ) => {
        if (typeof options === 'object' && options?.all) {
          callback(null, [record]);
          return;
        }
        callback(null, record.address, record.family);
      }) as never,
    },
  });
}

async function fetchSafeExternalAttachmentBytes(sourceUrl: string) {
  let current = new URL(sourceUrl);

  for (let hop = 0; hop <= MAX_ATTACHMENT_REDIRECTS; hop += 1) {
    const address = await resolveSafeAttachmentAddress(current);
    const dispatcher = createPinnedAttachmentDispatcher(address);

    try {
      const response = (await undiciFetch(current, {
        dispatcher,
        redirect: 'manual',
        signal: AbortSignal.timeout(ATTACHMENT_FETCH_TIMEOUT_MS),
      })) as unknown as Response;

      if (response.status >= 300 && response.status < 400) {
        await response.body?.cancel().catch(() => null);
        const location = response.headers.get('location');
        if (!location || hop === MAX_ATTACHMENT_REDIRECTS) {
          throw new Error('external_attachment_redirect_limit');
        }
        current = new URL(location, current);
        continue;
      }

      if (!response.ok) {
        await response.body?.cancel().catch(() => null);
        throw new Error(`external_attachment_fetch_failed_${response.status}`);
      }

      return await readBoundedResponseBytes({
        response,
        maxBytes: MAX_ATTACHMENT_BYTES,
        tooLargeMessage: 'external_attachment_too_large',
      });
    } finally {
      await dispatcher.close().catch(() => null);
    }
  }

  throw new Error('external_attachment_redirect_limit');
}

function buildStoragePath({
  adapter,
  channelId,
  externalMessageId,
  externalThreadId,
  filename,
  index,
}: {
  adapter: string;
  channelId: string;
  externalMessageId: string;
  externalThreadId: string;
  filename: string;
  index: number;
}) {
  const threadHash = shortHash(externalThreadId);
  const messageHash = shortHash(externalMessageId);
  return [
    'AI Agent Imports',
    normalizeSegment(adapter),
    normalizeSegment(channelId),
    threadHash,
    `${messageHash}-${index + 1}-${filename}`,
  ].join('/');
}

function deterministicAttachmentId(
  externalThreadId: string,
  externalMessageId: string,
  index: number
) {
  const hash = createHash('sha256')
    .update(`${externalThreadId}:${externalMessageId}:${index}`)
    .digest('hex');
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(
    13,
    16
  )}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

function shortHash(value: string) {
  return createHash('sha256').update(value).digest('hex').slice(0, 16);
}

function normalizeFilename(value: string) {
  const normalized = value
    .normalize('NFKC')
    .replace(/[\\/:*?"<>|]/gu, '-')
    .split('')
    .map((character) => (character.charCodeAt(0) < 32 ? '-' : character))
    .join('')
    .replace(/\s+/gu, ' ')
    .trim();
  return (normalized || 'attachment.bin').slice(0, 180);
}

function normalizeSegment(value: string) {
  return value
    .normalize('NFKC')
    .replace(/[^a-zA-Z0-9._-]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .slice(0, 80);
}

function normalizeContentType(value?: string) {
  if (!value || value.endsWith('/*')) return null;
  return value.split(';', 1)[0]?.trim().toLowerCase() || null;
}
