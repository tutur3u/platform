import { connection } from 'next/server';
import { withSessionAuth } from '@/lib/api-auth';
import { handleStaffAnnouncements } from '../../../staff-announcements';

export const POST = withSessionAuth<{ wsId: string; announcementId: string }>(
  async (request, { user }, { wsId, announcementId }) => {
    await connection();
    return handleStaffAnnouncements(request, user, wsId, {
      type: 'withdraw',
      announcementId,
    });
  },
  { allowAppSessionAuth: { targetApp: 'contacts', rejectCliOrigin: true } }
);
