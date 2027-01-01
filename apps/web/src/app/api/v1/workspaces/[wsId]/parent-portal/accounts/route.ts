import { connection } from 'next/server';
import { withSessionAuth } from '@/lib/api-auth';
import { handleStaffAccounts } from '../staff-accounts';

export const GET = withSessionAuth<{ wsId: string }>(
  async (request, { user }, { wsId }) => {
    await connection();
    return handleStaffAccounts(request, user, wsId);
  },
  { allowAppSessionAuth: { targetApp: 'contacts', rejectCliOrigin: true } }
);

export const POST = withSessionAuth<{ wsId: string }>(
  async (request, { user }, { wsId }) => {
    await connection();
    return handleStaffAccounts(request, user, wsId);
  },
  { allowAppSessionAuth: { targetApp: 'contacts', rejectCliOrigin: true } }
);
