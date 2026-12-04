import { z } from 'zod';

const providerId = z.string().regex(/^[a-z0-9_-]{1,128}$/iu);
export const roomVoiceSourceTrack = z.strictObject({
  sessionId: providerId,
  trackName: z.string().min(1).max(256),
});
const create = {
  voiceId: z.uuid(),
  nonce: z.uuid(),
};

export const roomVoiceAdapterCommand = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('ingest'), ...create }),
  z.strictObject({
    action: z.literal('egress'),
    ...create,
    source: roomVoiceSourceTrack,
  }),
  z.strictObject({
    action: z.literal('close'),
    adapterId: providerId,
    voiceId: z.uuid(),
    closeProof: z.string().regex(/^[a-f0-9]{64}$/u),
  }),
]);

export const roomVoiceAdapterSync = z.object({
  sources: z.array(
    roomVoiceSourceTrack.extend({ spokenFence: z.string().max(256).optional() })
  ),
  voice: z.object({ muted: z.boolean() }),
});

export const roomVoiceAdapterResponse = z.object({
  tracks: z
    .array(
      z.object({
        adapterId: providerId.optional(),
        sessionId: providerId.optional(),
        errorCode: z.string().optional(),
      })
    )
    .length(1),
});

const mediaGrant = z.strictObject({
  workspaceId: z.uuid(),
  meetingId: z.uuid(),
  voiceId: z.uuid(),
  nonce: z.uuid(),
  expiresAt: z.number().int().positive(),
});
type MediaGrant = z.infer<typeof mediaGrant>;
const MEDIA_GRANT_MAX_MS = 30_000;

async function mediaKey(secret: string) {
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

function mediaPayload(grant: MediaGrant) {
  return new TextEncoder().encode(
    JSON.stringify([
      'meet-room-voice-media',
      grant.workspaceId,
      grant.meetingId,
      grant.voiceId,
      grant.nonce,
      grant.expiresAt,
    ])
  );
}

export async function signRoomVoiceMedia(
  secret: string,
  input: Omit<MediaGrant, 'expiresAt'>,
  now = Date.now()
) {
  const grant = mediaGrant.parse({
    ...input,
    expiresAt: now + MEDIA_GRANT_MAX_MS,
  });
  const digest = await crypto.subtle.sign(
    'HMAC',
    await mediaKey(secret),
    mediaPayload(grant)
  );
  const signature = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('');
  return {
    ws: grant.workspaceId,
    voice: grant.voiceId,
    exp: String(grant.expiresAt),
    sig: signature,
  };
}

export async function verifyRoomVoiceMedia(
  secret: string,
  input: unknown,
  signature: string | null,
  now = Date.now()
) {
  const grant = mediaGrant.safeParse(input);
  if (
    !secret ||
    !grant.success ||
    grant.data.expiresAt <= now ||
    grant.data.expiresAt > now + MEDIA_GRANT_MAX_MS ||
    !signature ||
    !/^[a-f0-9]{64}$/u.test(signature)
  )
    return null;
  const proof = Uint8Array.from(signature.match(/../gu) ?? [], (byte) =>
    Number.parseInt(byte, 16)
  );
  const verified = await crypto.subtle.verify(
    'HMAC',
    await mediaKey(secret),
    proof,
    mediaPayload(grant.data)
  );
  return verified ? grant.data : null;
}
