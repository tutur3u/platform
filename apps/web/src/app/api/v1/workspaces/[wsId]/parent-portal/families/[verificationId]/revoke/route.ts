import { connection } from 'next/server';
import { withSessionAuth } from '@/lib/api-auth';
import { handleStaffParentPortal } from '../../../staff-parent-portal';

export const POST = withSessionAuth<{ wsId: string; verificationId: string }>(
  async (request, { user }, { wsId, verificationId }) => {
    await connection();
    return handleStaffParentPortal(request, user, wsId, {
      type: 'revoke',
      verificationId,
    });
  },
  { allowAppSessionAuth: { targetApp: 'contacts', rejectCliOrigin: true } }
);
