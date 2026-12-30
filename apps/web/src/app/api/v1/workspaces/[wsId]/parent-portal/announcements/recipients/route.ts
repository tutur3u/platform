import { connection } from 'next/server';
import { withSessionAuth } from '@/lib/api-auth';
import { handleStaffAnnouncements } from '../../staff-announcements';

export const GET = withSessionAuth<{ wsId: string }>(
  async (request, { user }, { wsId }) => {
    await connection();
    return handleStaffAnnouncements(request, user, wsId, { type: 'people' });
  },
  { allowAppSessionAuth: { targetApp: 'contacts', rejectCliOrigin: true } }
);
