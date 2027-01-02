import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { createWorkspaceStorageSignedReadUrl } from '@tuturuuu/storage-core/workspace-storage-provider';
import { parseMessageContent } from '@tuturuuu/users-core/lib/message-content';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { type ParentHandler, unavailable } from './parent-responses';

const MEDIA_SECONDS = 60 * 60;

/** As private.read_partner_parent_message returns it. */
const answer = z.strictObject({
  message: z
    .strictObject({
      id: z.uuid(),
      createdAt: z.iso.datetime({ offset: true }),
      title: z.string().min(1),
      body: z.string().min(1),
      content: z.unknown(),
      wsId: z.guid(),
      media: z.array(
        z.strictObject({
          id: z.uuid(),
          kind: z.enum(['image', 'video']),
          path: z.string().startsWith('.tuturuuu/parent-messages/'),
        })
      ),
    })
    .nullable(),
});

const notFound = () =>
  NextResponse.json({ error: 'not_found' }, { status: 404 });

/**
 * One message of the center with its formatted text and links to its files.
 * The links work for an hour. Where the files are stored is never sent.
 */
export const readMessage: ParentHandler = async (
  _request,
  { id: parentId, partner },
  params
) => {
  const noticeId = z.uuid().safeParse(params.noticeId);
  if (!noticeId.success) return notFound();
  const db = await createAdminClient({ noCookie: true });
  // The generated database types do not list this function yet.
  const scoped = db.schema('private') as unknown as {
    rpc: (
      fn: string,
      args: Record<string, string>
    ) => PromiseLike<{ data: unknown; error: unknown }>;
  };
  const { data, error } = await scoped.rpc('read_partner_parent_message', {
    p_partner: partner,
    p_parent_id: parentId,
    p_notice_id: noticeId.data.toLowerCase(),
  });
  if (error) return unavailable();
  const { message } = answer.parse(data);
  if (!message) return notFound();
  const { content, media, wsId, ...words } = message;
  const links = await Promise.all(
    media.map(async ({ id, kind, path }) => ({
      id,
      kind,
      url: await createWorkspaceStorageSignedReadUrl(wsId, path, {
        expiresIn: MEDIA_SECONDS,
      }).catch(() => null),
    }))
  );
  return NextResponse.json({
    message: {
      ...words,
      content: content == null ? null : parseMessageContent(content),
      // A file that cannot be reached now leaves the words readable.
      media: links.filter(({ url }) => url !== null),
    },
  });
};
