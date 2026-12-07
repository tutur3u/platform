import { createHash } from 'node:crypto';
import PostalMime from 'postal-mime';
import { firstAddress, flattenAddresses } from '../../../email-worker';
import type { AnyRecord, ParsedEmail } from '../inbound/types';
import type { MailStoredObjectLocation } from '../storage';

const MAX_RAW_BYTES = 25 * 1024 * 1024;

export type ReadStoredMail = (
  location: MailStoredObjectLocation
) => Promise<Uint8Array>;

function privateTable(client: AnyRecord, table: string) {
  return client.schema('private').from(table);
}

async function rawLocation(
  admin: AnyRecord,
  raw: AnyRecord
): Promise<MailStoredObjectLocation | null> {
  if (!raw.stored_object_id) {
    return raw.s3_bucket && raw.s3_key
      ? { provider: 's3', bucketName: raw.s3_bucket, objectKey: raw.s3_key }
      : null;
  }
  const { data, error } = await privateTable(admin, 'mail_stored_objects')
    .select('provider,bucket_name,object_key')
    .eq('id', raw.stored_object_id)
    .eq('object_kind', 'raw_mime')
    .is('deleted_at', null)
    .maybeSingle();
  if (error) throw error;
  return data
    ? {
        provider: data.provider,
        bucketName: data.bucket_name,
        objectKey: data.object_key,
      }
    : null;
}

/** The same mapping the inbound email worker applies to a new delivery. */
async function parseStoredMime(bytes: Uint8Array) {
  const mime = await PostalMime.parse(bytes, {
    attachmentEncoding: 'arraybuffer',
    maxHeadersSize: 256 * 1024,
    maxNestingDepth: 40,
  });
  return {
    bodyHtml: mime.html ?? null,
    bodyText: mime.text ?? null,
    cc: flattenAddresses(mime.cc),
    from: firstAddress(mime.from),
    headers: Object.fromEntries(
      mime.headers.map((header) => [header.key, header.value])
    ),
    inReplyTo: mime.inReplyTo ?? null,
    internetMessageId: mime.messageId ?? null,
    references: mime.references?.split(/\s+/u).filter(Boolean) ?? [],
    subject: mime.subject ?? '(no subject)',
    to: flattenAddresses(mime.to),
  };
}

/**
 * Loads a catch-all message's stored MIME, verifies it against the recorded
 * digest, and rebuilds the parsed message. Attachment rows reuse the objects
 * the first delivery stored.
 */
export async function loadStoredMessage(
  admin: AnyRecord,
  source: AnyRecord,
  read: ReadStoredMail
): Promise<
  | { ok: true; parsed: ParsedEmail; sha256: string }
  | {
      ok: false;
      reason:
        | 'attachments_missing'
        | 'quarantined'
        | 'raw_mismatch'
        | 'raw_missing';
    }
> {
  if (!source.raw_message_id) return { ok: false, reason: 'raw_missing' };
  const { data: raw, error } = await privateTable(admin, 'mail_raw_messages')
    .select('stored_object_id,s3_bucket,s3_key,sha256,status')
    .eq('id', source.raw_message_id)
    .maybeSingle();
  if (error) throw error;
  if (!raw?.sha256) return { ok: false, reason: 'raw_missing' };
  if (raw.status === 'quarantined') return { ok: false, reason: 'quarantined' };

  const location = await rawLocation(admin, raw);
  if (!location) return { ok: false, reason: 'raw_missing' };
  let bytes: Uint8Array;
  try {
    bytes = await read(location);
  } catch {
    return { ok: false, reason: 'raw_missing' };
  }
  if (
    bytes.byteLength > MAX_RAW_BYTES ||
    createHash('sha256').update(bytes).digest('hex') !== raw.sha256
  ) {
    return { ok: false, reason: 'raw_mismatch' };
  }

  const { data: attachments, error: attachmentError } = await privateTable(
    admin,
    'mail_attachments'
  )
    .select(
      'content_id,content_type,disposition,filename,size_bytes,stored_object_id'
    )
    .eq('message_id', source.id)
    .order('id');
  if (attachmentError) throw attachmentError;
  if (source.has_attachments && !attachments?.length) {
    return { ok: false, reason: 'attachments_missing' };
  }

  return {
    ok: true,
    sha256: raw.sha256,
    parsed: {
      ...(await parseStoredMime(bytes)),
      attachments: (attachments ?? []).map((attachment: AnyRecord) => ({
        contentId: attachment.content_id,
        contentType: attachment.content_type,
        disposition: attachment.disposition,
        filename: attachment.filename,
        sizeBytes: attachment.size_bytes,
        storedObjectId: attachment.stored_object_id,
      })),
    },
  };
}
