import { connection } from 'next/server';
import { withSessionAuth } from '@/lib/api-auth';
import { handleStaffParentPortal } from '../staff-parent-portal';

export const GET = withSessionAuth<{ wsId: string }>(
  async (request, { user }, { wsId }) => {
    await connection();
    return handleStaffParentPortal(request, user, wsId, { type: 'families' });
  },
  { allowAppSessionAuth: { targetApp: 'contacts', rejectCliOrigin: true } }
);

export const POST = withSessionAuth<{ wsId: string }>(
  async (request, { user }, { wsId }) => {
    await connection();
    return handleStaffParentPortal(request, user, wsId, { type: 'verify' });
  },
  { allowAppSessionAuth: { targetApp: 'contacts', rejectCliOrigin: true } }
);
