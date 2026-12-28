import { createAdminClient } from '@tuturuuu/supabase/next/server';
import {
  encodeStoragePath,
  sanitizePathStrict,
} from '@tuturuuu/utils/storage-path';
import { canAccessAiChatAttachments } from '../../chat/attachment-access';
import {
  commitFixedAiCreditReservation,
  releaseFixedAiCreditReservation,
  reserveFixedAiCredits,
} from '../../credits/reservations';
import type { MiraToolContext } from '../mira-tools';

const MARKITDOWN_COST_CREDITS = 100;
const CREDIT_FEATURE = 'chat' as const;
const MARKITDOWN_LEDGER_MODEL = 'markitdown/conversion';
const DEFAULT_MARKITDOWN_TIMEOUT_MS = 30_000;
const MIN_MARKITDOWN_TIMEOUT_MS = 1_000;
const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
  'youtu.be',
  'www.youtu.be',
]);

// Signed-URL remediation re-keys objects to `{uuidv4}-{original name}`.
const REKEY_PREFIX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}-/i;

function stripTimestampPrefix(name: string): string {
  const original = name.replace(REKEY_PREFIX, '');
  const match = original.match(/^\d+_(.+)$/);
  return match?.[1] ?? original;
}

function isUnsafeStoragePath(value: string): boolean {
  return sanitizePathStrict(value) !== value;
}

function isLikelyBareFileName(value: string): boolean {
  return Boolean(value) && !value.includes('/') && !value.includes(':');
}

function parseUserGroupStoragePath(value: string, wsId: string) {
  const prefix = `${wsId}/user-groups/`;
  if (!value.startsWith(prefix)) return null;

  const remainingPath = value.slice(prefix.length);
  const firstSlashIndex = remainingPath.indexOf('/');
  if (firstSlashIndex <= 0 || firstSlashIndex === remainingPath.length - 1) {
    return null;
  }

  return {
    groupId: remainingPath.slice(0, firstSlashIndex),
    storagePath: value,
  };
}

function getStoragePathFileName(value: string): string {
  return value.split('/').pop() ?? value;
}

function normalizeYoutubeUrl(value: string): string | null {
  try {
    const parsed = new URL(value);
    const hostname = parsed.hostname.toLowerCase();
    if (parsed.protocol !== 'https:') return null;
    if (!YOUTUBE_HOSTS.has(hostname)) return null;

    if (hostname === 'youtu.be' || hostname === 'www.youtu.be') {
      return parsed.pathname.length > 1 ? parsed.toString() : null;
    }

    const isKnownYoutubePath =
      parsed.pathname === '/watch' ||
      parsed.pathname.startsWith('/shorts/') ||
      parsed.pathname.startsWith('/embed/') ||
      parsed.pathname.startsWith('/live/');

    if (!isKnownYoutubePath) return null;
    if (parsed.pathname === '/watch' && !parsed.searchParams.get('v')) {
      return null;
    }

    return parsed.toString();
  } catch {
    return null;
  }
}

function parseBaseUrl(value: string): string | null {
  try {
    const parsed = new URL(value);
    const isLocalhost =
      parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
    const isDockerInternalHost =
      parsed.hostname === 'markitdown' ||
      parsed.hostname === 'host.docker.internal';

    // Require HTTPS, except for local and Docker-internal service calls.
    if (
      parsed.protocol !== 'https:' &&
      !((isLocalhost || isDockerInternalHost) && parsed.protocol === 'http:')
    ) {
      return null;
    }

    parsed.search = '';
    parsed.hash = '';
    return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

function resolveConfiguredMarkitdownUrl(): string | null {
  const endpointUrl = process.env.MARKITDOWN_ENDPOINT_URL?.trim();
  if (!endpointUrl) return null;

  const normalizedEndpointUrl = parseBaseUrl(endpointUrl);
  if (!normalizedEndpointUrl) return null;
  return normalizedEndpointUrl;
}

function resolveDiscordMarkitdownUrl(): string | null {
  const deploymentUrl = process.env.DISCORD_APP_DEPLOYMENT_URL?.trim();
  if (!deploymentUrl) return null;
  const normalizedBaseUrl = parseBaseUrl(deploymentUrl);
  if (!normalizedBaseUrl) return null;
  return `${normalizedBaseUrl}/markitdown`;
}

function resolveDiscordMarkitdownSecret(): string | null {
  return (
    process.env.MARKITDOWN_ENDPOINT_SECRET?.trim() ||
    process.env.VERCEL_CRON_SECRET?.trim() ||
    process.env.CRON_SECRET?.trim() ||
    null
  );
}

function resolveMarkitdownTimeoutMs(): number {
  const rawTimeoutMs = process.env.MARKITDOWN_TIMEOUT_MS?.trim();
  if (!rawTimeoutMs) {
    return DEFAULT_MARKITDOWN_TIMEOUT_MS;
  }

  const parsedTimeoutMs = Number(rawTimeoutMs);
  if (!Number.isFinite(parsedTimeoutMs) || parsedTimeoutMs <= 0) {
    return DEFAULT_MARKITDOWN_TIMEOUT_MS;
  }

  return Math.max(MIN_MARKITDOWN_TIMEOUT_MS, Math.floor(parsedTimeoutMs));
}

type ConversionFailure = {
  ok: false;
  code?: 'INSUFFICIENT_CREDITS';
  error: string;
};

type HeldConversion = {
  ok: true;
  conversion: {
    markdown: string;
    title: string | null;
    fileName: string | null;
    storagePath: string | null;
    url: string | null;
    truncated: boolean;
  };
  requestId: string;
  status: number;
  commit: () => ReturnType<typeof commitMarkitdownCredits>;
  release: (reason: string) => Promise<void>;
};

/** The held conversion credits. The caller must settle them exactly once. */
export type HeldConversionCharge = {
  /**
   * Takes the held credits and returns how many were charged. If they cannot
   * be taken they are given back and the result is 0. Never throws.
   */
  commit: () => Promise<number>;
  /** Gives the held credits back. Never throws. */
  release: (reason: string) => Promise<void>;
};

async function reserveMarkitdownCredits(
  sbAdmin: { rpc: unknown },
  billingWsId: string,
  ctx: MiraToolContext,
  metadata: Record<string, unknown>
): Promise<
  | { ok: true; reservationId: string; remainingCredits: number }
  | ConversionFailure
> {
  const result = await reserveFixedAiCredits(
    {
      wsId: billingWsId,
      userId: ctx.userId,
      amount: MARKITDOWN_COST_CREDITS,
      modelId: MARKITDOWN_LEDGER_MODEL,
      feature: CREDIT_FEATURE,
      metadata: {
        ...metadata,
        fixedCredits: MARKITDOWN_COST_CREDITS,
        source: 'markitdown_tool',
      },
    },
    sbAdmin
  );

  if (!result.success || !result.reservationId) {
    if (result.errorCode === 'INSUFFICIENT_CREDITS') {
      return {
        ok: false,
        code: 'INSUFFICIENT_CREDITS',
        error: `Insufficient credits. This conversion needs ${MARKITDOWN_COST_CREDITS} credits.`,
      };
    }
    return { ok: false, error: 'Failed to reserve AI credits.' };
  }

  return {
    ok: true,
    reservationId: result.reservationId,
    remainingCredits: result.remainingCredits,
  };
}

async function commitMarkitdownCredits(
  sbAdmin: { rpc: unknown },
  reservationId: string,
  metadata: Record<string, unknown>
): Promise<
  { ok: true; remainingCredits: number } | { ok: false; error: string }
> {
  const result = await commitFixedAiCreditReservation(
    reservationId,
    {
      ...metadata,
      fixedCredits: MARKITDOWN_COST_CREDITS,
      source: 'markitdown_tool',
    },
    sbAdmin
  );

  if (!result.success) {
    if (result.errorCode === 'RESERVATION_EXPIRED') {
      return {
        ok: false,
        error:
          'AI credit reservation expired before the conversion could be completed.',
      };
    }
    return { ok: false, error: 'Failed to deduct AI credits.' };
  }

  return {
    ok: true,
    remainingCredits: result.remainingCredits,
  };
}

async function releaseMarkitdownCredits(
  sbAdmin: { rpc: unknown },
  reservationId: string,
  metadata: Record<string, unknown>,
  requestId: string
): Promise<void> {
  const result = await releaseFixedAiCreditReservation(
    reservationId,
    {
      ...metadata,
      fixedCredits: MARKITDOWN_COST_CREDITS,
      source: 'markitdown_tool',
    },
    sbAdmin
  );

  if (!result.success) {
    console.error('MarkItDown: failed to release AI credit reservation:', {
      category: 'credit release failed',
      requestId,
    });
  }
}

/** Converts the file and leaves its credits held for the caller to settle. */
async function convertFileHoldingCredits(
  args: Record<string, unknown>,
  ctx: MiraToolContext
): Promise<HeldConversion | ConversionFailure> {
  const billingWsId = ctx.creditWsId ?? ctx.wsId;
  const markitdownUrl =
    resolveConfiguredMarkitdownUrl() ?? resolveDiscordMarkitdownUrl();
  const markitdownSecret = resolveDiscordMarkitdownSecret();

  if (!markitdownUrl) {
    return {
      ok: false,
      error:
        'MarkItDown endpoint is not configured. Set MARKITDOWN_ENDPOINT_URL or DISCORD_APP_DEPLOYMENT_URL.',
    };
  }

  if (!markitdownSecret) {
    return {
      ok: false,
      error:
        'MarkItDown endpoint secret is not configured. Set MARKITDOWN_ENDPOINT_SECRET or CRON secret.',
    };
  }

  const storagePathArg =
    typeof args.storagePath === 'string' ? args.storagePath.trim() : '';
  const sourceUrlArg = typeof args.url === 'string' ? args.url.trim() : '';
  const fileNameArg =
    typeof args.fileName === 'string' ? args.fileName.trim() : '';
  const maxCharactersRaw =
    typeof args.maxCharacters === 'number' &&
    Number.isFinite(args.maxCharacters)
      ? Math.floor(args.maxCharacters)
      : 120_000;
  const maxCharacters = Math.min(Math.max(maxCharactersRaw, 10_000), 120_000);

  const expectedPrefix = `${ctx.wsId}/chats/ai/resources/`;
  const chatFolder = ctx.chatId
    ? `${ctx.wsId}/chats/ai/resources/${ctx.chatId}`
    : '';
  let targetPath = storagePathArg;
  let sourceUrl = sourceUrlArg ? normalizeYoutubeUrl(sourceUrlArg) : null;
  let selectedFileName = '';

  if (sourceUrlArg && !sourceUrl) {
    return {
      ok: false,
      error:
        'Invalid URL for MarkItDown. Direct URL conversion currently supports HTTPS YouTube links only.',
    };
  }

  if (!sourceUrl && targetPath) {
    sourceUrl = normalizeYoutubeUrl(targetPath);
    if (sourceUrl) {
      targetPath = '';
    }
  }

  if (!sourceUrl && targetPath) {
    if (isUnsafeStoragePath(targetPath)) {
      return { ok: false, error: 'Invalid storagePath for current workspace.' };
    }

    const userGroupStoragePath = parseUserGroupStoragePath(
      targetPath,
      ctx.wsId
    );

    if (chatFolder && targetPath.startsWith(`${chatFolder}/`)) {
      selectedFileName = getStoragePathFileName(targetPath);
    } else if (userGroupStoragePath) {
      let canReadUserGroupStorage = false;
      try {
        canReadUserGroupStorage = Boolean(
          await ctx.canReadUserGroupStorage?.({
            groupId: userGroupStoragePath.groupId,
            storagePath: userGroupStoragePath.storagePath,
            wsId: ctx.wsId,
          })
        );
      } catch {
        canReadUserGroupStorage = false;
      }

      if (!canReadUserGroupStorage) {
        return {
          ok: false,
          error: 'You do not have permission to read this user-group file.',
        };
      }

      selectedFileName = getStoragePathFileName(targetPath);
    } else if (isLikelyBareFileName(targetPath)) {
      selectedFileName = targetPath;
      targetPath = '';
    } else if (chatFolder && targetPath.startsWith(expectedPrefix)) {
      // The client can still show pre-move temp attachment paths while the
      // server has already moved the object into the chat folder. Resolve the
      // basename against the current chat instead of failing on stale metadata.
      selectedFileName = fileNameArg || getStoragePathFileName(targetPath);
      targetPath = '';
    } else {
      return { ok: false, error: 'Invalid storagePath for current workspace.' };
    }
  } else if (!sourceUrl) {
    selectedFileName = fileNameArg;
  }

  const sbAdmin = await createAdminClient();
  if (
    !sourceUrl &&
    (!targetPath || (chatFolder && targetPath.startsWith(`${chatFolder}/`))) &&
    ctx.chatId &&
    !(await canAccessAiChatAttachments({
      supabase: sbAdmin,
      wsId: ctx.wsId,
      chatId: ctx.chatId,
      actorId: ctx.userId,
    }))
  ) {
    return { ok: false, error: 'Chat attachments are unavailable.' };
  }

  if (!sourceUrl && !targetPath) {
    if (!ctx.chatId) {
      return {
        ok: false,
        error:
          'No file specified and chat context is missing. Provide `storagePath`.',
      };
    }

    const { data: listedFiles, error: listError } = await sbAdmin.storage
      .from('workspaces')
      .list(chatFolder, {
        limit: 100,
        sortBy: { column: 'created_at', order: 'desc' },
      });

    if (listError) {
      return {
        ok: false,
        error: `Failed to list chat files: ${listError.message}`,
      };
    }

    const realFiles = (listedFiles ?? []).filter(
      (entry) => entry.id != null && entry.name !== '.emptyFolderPlaceholder'
    );

    if (realFiles.length === 0) {
      return { ok: false, error: 'No files found in this chat.' };
    }

    const pickedFile = selectedFileName
      ? realFiles.find(
          (entry) =>
            entry.name.toLowerCase() === selectedFileName.toLowerCase() ||
            stripTimestampPrefix(entry.name).toLowerCase() ===
              selectedFileName.toLowerCase()
        )
      : realFiles[0];

    if (!pickedFile) {
      return {
        ok: false,
        error: `File "${selectedFileName}" was not found in this chat.`,
      };
    }

    selectedFileName = pickedFile.name;
    targetPath = `${chatFolder}/${pickedFile.name}`;
  }

  const requestId = ctx.requestId ?? crypto.randomUUID();

  const reservation = await reserveMarkitdownCredits(
    sbAdmin,
    billingWsId,
    ctx,
    {
      ...(sourceUrl
        ? { sourceType: 'youtube_url', sourceUrl }
        : {
            sourceType: 'storage_file',
            targetPath,
            selectedFileName: stripTimestampPrefix(selectedFileName),
          }),
    }
  );

  if (!reservation.ok) return reservation;

  const reservationId = reservation.reservationId;
  const release = (reason: string) =>
    releaseMarkitdownCredits(
      sbAdmin,
      reservationId,
      {
        wsId: ctx.wsId,
        userId: ctx.userId,
        ...(sourceUrl
          ? { sourceType: 'youtube_url', sourceUrl }
          : {
              sourceType: 'storage_file',
              targetPath,
              selectedFileName: stripTimestampPrefix(selectedFileName),
            }),
        reason,
      },
      requestId
    );
  let converted = false;

  try {
    let signedReadUrl = '';
    if (!sourceUrl) {
      const { data: signedReadData, error: signedReadError } =
        await sbAdmin.storage
          .from('workspaces')
          .createSignedUrl(encodeStoragePath(targetPath), 120);

      signedReadUrl = signedReadData?.signedUrl ?? '';

      if (signedReadError || !signedReadUrl) {
        return {
          ok: false,
          error: `Failed to create signed download URL: ${signedReadError?.message ?? 'No URL returned'}`,
        };
      }
    }

    const markitdownTimeoutMs = resolveMarkitdownTimeoutMs();
    const abortController = new AbortController();
    const timeoutId = setTimeout(
      () => abortController.abort(),
      markitdownTimeoutMs
    );

    let conversionResponse: Response;
    try {
      conversionResponse = await fetch(markitdownUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${markitdownSecret}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(
          sourceUrl
            ? {
                url: sourceUrl,
                filename: fileNameArg || 'youtube.md',
                enable_plugins: true,
              }
            : {
                signed_url: signedReadUrl,
                filename: stripTimestampPrefix(selectedFileName),
                enable_plugins: true,
              }
        ),
        signal: abortController.signal,
      });
    } catch (error) {
      const timedOut = error instanceof Error && error.name === 'AbortError';
      const message = timedOut
        ? `MarkItDown conversion timed out after ${markitdownTimeoutMs}ms.`
        : 'Failed to reach MarkItDown conversion service.';
      console.error('MarkItDown conversion failed', {
        category: timedOut ? 'timeout' : 'fetch error',
        status: null,
        requestId,
      });
      return { ok: false, error: message };
    } finally {
      clearTimeout(timeoutId);
    }

    if (!conversionResponse.ok) {
      void conversionResponse.body?.cancel().catch(() => {});
      console.error('MarkItDown conversion failed', {
        category: 'HTTP error',
        status: conversionResponse.status,
        requestId,
      });
      return {
        ok: false,
        error: `MarkItDown conversion failed (status ${conversionResponse.status}).`,
      };
    }

    let payload: { ok?: boolean; markdown?: unknown; title?: unknown };
    try {
      payload = (await conversionResponse.json()) as {
        ok?: boolean;
        markdown?: unknown;
        title?: unknown;
      };
    } catch {
      console.error('MarkItDown conversion failed', {
        category: 'JSON error',
        status: conversionResponse.status,
        requestId,
      });
      return { ok: false, error: 'MarkItDown conversion failed.' };
    }
    const markdown =
      typeof payload.markdown === 'string' ? payload.markdown.trim() : '';

    if (!markdown) {
      return { ok: false, error: 'MarkItDown returned empty markdown.' };
    }

    const wasTruncated = markdown.length > maxCharacters;
    const finalMarkdown = wasTruncated
      ? `${markdown.slice(0, maxCharacters)}\n\n[...truncated for token safety...]`
      : markdown;

    converted = true;
    return {
      ok: true,
      conversion: {
        markdown: finalMarkdown,
        title: typeof payload.title === 'string' ? payload.title : null,
        fileName: sourceUrl
          ? fileNameArg || null
          : stripTimestampPrefix(selectedFileName),
        storagePath: sourceUrl ? null : targetPath,
        url: sourceUrl,
        truncated: wasTruncated,
      },
      requestId,
      status: conversionResponse.status,
      commit: () =>
        commitMarkitdownCredits(sbAdmin, reservationId, {
          wsId: billingWsId,
          userId: ctx.userId,
          ...(sourceUrl
            ? { sourceType: 'youtube_url', sourceUrl }
            : {
                sourceType: 'storage_file',
                targetPath,
                selectedFileName: stripTimestampPrefix(selectedFileName),
              }),
          markdownLength: markdown.length,
          maxCharacters,
          truncated: wasTruncated,
        }),
      release,
    };
  } finally {
    if (!converted) await release('markitdown_execution_failed');
  }
}

function logFailedCommit({ requestId, status }: HeldConversion) {
  console.error(
    'MarkItDown: conversion succeeded but reserved credit commit failed:',
    { category: 'credit commit failed', status, requestId }
  );
}

export async function executeConvertFileToMarkdown(
  args: Record<string, unknown>,
  ctx: MiraToolContext
) {
  const held = await convertFileHoldingCredits(args, ctx);
  if (!held.ok) return { ok: false, error: held.error };

  const { markdown, title, fileName, storagePath, url, truncated } =
    held.conversion;
  let charged = false;
  try {
    const deduction = await held.commit();
    if (!deduction.ok) {
      logFailedCommit(held);
      return {
        ok: false,
        error: deduction.error,
        title,
        fileName,
        storagePath,
        url,
        truncated,
        creditDeductionError: deduction.error,
      };
    }

    charged = true;
    return {
      ok: true,
      markdown,
      title,
      fileName,
      storagePath,
      url,
      creditsCharged: MARKITDOWN_COST_CREDITS,
      remainingCredits: deduction.remainingCredits,
      truncated,
    };
  } finally {
    if (!charged) await held.release('markitdown_execution_failed');
  }
}

/**
 * Converts a file for a caller whose own work decides whether the conversion
 * is charged: the credits stay held until the caller commits or releases them.
 * A hold nobody settles expires and returns to the balance.
 */
export async function convertFileToMarkdownWithHeldCharge(
  args: Record<string, unknown>,
  ctx: MiraToolContext
): Promise<
  | ({ ok: true; charge: HeldConversionCharge } & HeldConversion['conversion'])
  | ConversionFailure
> {
  const held = await convertFileHoldingCredits(args, ctx);
  if (!held.ok) return held;

  const release = (reason: string) =>
    held.release(reason).catch(() => undefined);
  const tryCommit = () =>
    held.commit().then(
      ({ ok }) => ok,
      () => false
    );

  return {
    ok: true,
    ...held.conversion,
    charge: {
      commit: async () => {
        // Committing twice charges once, so a lost answer is safe to repeat.
        if ((await tryCommit()) || (await tryCommit())) {
          return MARKITDOWN_COST_CREDITS;
        }
        logFailedCommit(held);
        await release('credit_commit_failed');
        return 0;
      },
      release,
    },
  };
}
