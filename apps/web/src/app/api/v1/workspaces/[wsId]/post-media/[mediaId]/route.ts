import { connection } from 'next/server';
import { withSessionAuth } from '@/lib/api-auth';
import { handlePostMedia } from '../post-media';

export const POST = withSessionAuth<{ wsId: string; mediaId: string }>(
  async (request, { user }, { wsId, mediaId }) => {
    await connection();
    return handlePostMedia(request, user, wsId, {
      type: 'finish',
      mediaId,
    });
  },
  { allowAppSessionAuth: { targetApp: 'contacts', rejectCliOrigin: true } }
);
