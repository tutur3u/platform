import { connection } from 'next/server';
import { withSessionAuth } from '@/lib/api-auth';
import { handleStaffParentPortal } from '../../../../staff-parent-portal';

export const GET = withSessionAuth<{
  wsId: string;
  verificationId: string;
  invoiceId: string;
}>(
  async (request, { user }, { wsId, verificationId, invoiceId }) => {
    await connection();
    return handleStaffParentPortal(request, user, wsId, {
      type: 'invoice',
      verificationId,
      invoiceId,
    });
  },
  { allowAppSessionAuth: { targetApp: 'contacts', rejectCliOrigin: true } }
);
