import { connection } from 'next/server';
import { withSessionAuth } from '@/lib/api-auth';
import { handleStaffParentPortal } from '../../../../staff-parent-portal';

export const GET = withSessionAuth<{
  wsId: string;
  verificationId: string;
  reportId: string;
}>(
  async (request, { user }, { wsId, verificationId, reportId }) => {
    await connection();
    return handleStaffParentPortal(request, user, wsId, {
      type: 'records',
      verificationId,
      reportId,
    });
  },
  { allowAppSessionAuth: { targetApp: 'contacts', rejectCliOrigin: true } }
);
