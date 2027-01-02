import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { connection, NextResponse } from 'next/server';
import { isPostEmailMediaSignature } from '@/lib/post-email-media';
import { mediaId as id, signMedia } from '@/lib/rich-media/files';

const headers = {
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex',
};
const missing = () => new NextResponse(null, { status: 404, headers });

/** Opens one file of a class post from its email. The signature is the access. */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ mediaId: string }> }
) {
  await connection();
  const mediaId = id.safeParse((await params).mediaId);
  const signature = new URL(request.url).searchParams.get('signature');
  if (
    !mediaId.success ||
    !signature ||
    !isPostEmailMediaSignature(mediaId.data, signature)
  ) {
    return missing();
  }
  try {
    const db = await createAdminClient({ noCookie: true });
    const { data, error } = await db
      .schema('private')
      .from('user_group_post_media')
      .select('ws_id, path, mime')
      .eq('id', mediaId.data)
      .not('used_at', 'is', null)
      .maybeSingle();
    if (error) throw error;
    if (!data) return missing();
    return NextResponse.redirect(
      await signMedia(data.ws_id, data.path, data.mime),
      { status: 302, headers }
    );
  } catch (error) {
    console.error('Post email file request failed', {
      name: error instanceof Error ? error.name : 'unknown',
    });
    return new NextResponse(null, { status: 503, headers });
  }
}
