import { connection } from 'next/server';
import { withSessionAuth } from '@/lib/api-auth';
import { handleStaffAnnouncements } from '../../../staff-announcements';

export const PUT = withSessionAuth<{ wsId: string; draftId: string }>(
  async (request, { user }, { wsId, draftId }) => {
    await connection();
    return handleStaffAnnouncements(request, user, wsId, {
      type: 'save_draft',
      draftId,
    });
  },
  { allowAppSessionAuth: { targetApp: 'contacts', rejectCliOrigin: true } }
);

export const DELETE = withSessionAuth<{ wsId: string; draftId: string }>(
  async (request, { user }, { wsId, draftId }) => {
    await connection();
    return handleStaffAnnouncements(request, user, wsId, {
      type: 'delete_draft',
      draftId,
    });
  },
  { allowAppSessionAuth: { targetApp: 'contacts', rejectCliOrigin: true } }
);
