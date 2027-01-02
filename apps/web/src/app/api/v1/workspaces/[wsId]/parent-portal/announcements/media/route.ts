import { connection } from 'next/server';
import { withSessionAuth } from '@/lib/api-auth';
import { handleStaffMessageMedia } from '../../staff-message-media';

export const GET = withSessionAuth<{ wsId: string }>(
  async (request, { user }, { wsId }) => {
    await connection();
    return handleStaffMessageMedia(request, user, wsId, { type: 'read' });
  },
  { allowAppSessionAuth: { targetApp: 'contacts', rejectCliOrigin: true } }
);

export const POST = withSessionAuth<{ wsId: string }>(
  async (request, { user }, { wsId }) => {
    await connection();
    return handleStaffMessageMedia(request, user, wsId, { type: 'start' });
  },
  { allowAppSessionAuth: { targetApp: 'contacts', rejectCliOrigin: true } }
);
