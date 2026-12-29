import { connection } from 'next/server';
import { withSessionAuth } from '@/lib/api-auth';
import { handleStaffParentPortal } from '../../../../staff-parent-portal';

export const GET = withSessionAuth<{
  wsId: string;
  verificationId: string;
  postId: string;
}>(
  async (request, { user }, { wsId, verificationId, postId }) => {
    await connection();
    return handleStaffParentPortal(request, user, wsId, {
      type: 'daily',
      verificationId,
      postId,
    });
  },
  { allowAppSessionAuth: { targetApp: 'contacts', rejectCliOrigin: true } }
);
