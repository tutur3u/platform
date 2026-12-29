import { connection } from 'next/server';
import { withSessionAuth } from '@/lib/api-auth';
import { handleStaffReports } from '../../staff-reports';

export const POST = withSessionAuth<{ wsId: string }>(
  async (request, { user }, { wsId }) => {
    await connection();
    return handleStaffReports(request, user, wsId, 'status');
  },
  { allowAppSessionAuth: { targetApp: 'contacts', rejectCliOrigin: true } }
);
